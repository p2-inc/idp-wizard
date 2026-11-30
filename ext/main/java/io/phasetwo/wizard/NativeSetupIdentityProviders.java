package io.phasetwo.wizard;

import jakarta.ws.rs.BadRequestException;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.NotFoundException;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.util.Base64;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.keycloak.broker.provider.IdentityProvider;
import org.keycloak.broker.provider.IdentityProviderFactory;
import org.keycloak.events.admin.AdminEvent;
import org.keycloak.events.admin.AuthDetails;
import org.keycloak.events.admin.OperationType;
import org.keycloak.events.admin.ResourceType;
import org.keycloak.models.AbstractKeycloakTransaction;
import org.keycloak.models.IdentityProviderMapperModel;
import org.keycloak.models.IdentityProviderModel;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.ModelDuplicateException;
import org.keycloak.models.OrganizationModel;
import org.keycloak.models.RealmModel;
import org.keycloak.models.utils.ModelToRepresentation;
import org.keycloak.models.utils.RepresentationToModel;
import org.keycloak.organization.OrganizationProvider;
import org.keycloak.representations.idm.IdentityProviderMapperRepresentation;
import org.keycloak.representations.idm.IdentityProviderRepresentation;
import org.keycloak.services.ErrorResponse;
import org.keycloak.services.resources.admin.AdminEventBuilder;

/** SAML and OIDC setup for the single provider reserved by the redeemed invitation. */
@Consumes(MediaType.APPLICATION_JSON)
@Produces(MediaType.APPLICATION_JSON)
public class NativeSetupIdentityProviders {
  private static final int MAX_METADATA_BYTES = 1024 * 1024;
  private final KeycloakSession session;
  private final OrganizationModel organization;
  private final RealmModel realm;
  private final String connectionId;

  NativeSetupIdentityProviders(
      KeycloakSession session, OrganizationModel organization, String connectionId) {
    this.session = session;
    this.organization = organization;
    this.realm = session.getContext().getRealm();
    this.connectionId = connectionId;
  }

  @POST
  @Path("import-config")
  public Map<String, String> importOidcEndpoints(Map<String, String> request) {
    if (request == null
        || !"oidc".equals(request.get("providerId"))
        || request.containsKey("fromUrl"))
      throw new BadRequestException("Upload the metadata document or enter the OIDC endpoints.");
    return NativeDelegatedConfig.oidcEndpoints(request);
  }

  @POST
  @Path("import-config")
  @Consumes(MediaType.MULTIPART_FORM_DATA)
  public Map<String, String> importFile() throws IOException {
    var form = session.getContext().getHttpRequest().getMultiPartFormParameters();
    if (form.getFirst("providerId") == null || form.getFirst("file") == null)
      throw new BadRequestException("Provider type and metadata file are required.");
    String protocol = form.getFirst("providerId").asString();
    IdentityProviderFactory<?> factory = factory(protocol);
    try (InputStream stream = form.getFirst("file").asInputStream()) {
      byte[] bytes = stream.readNBytes(MAX_METADATA_BYTES + 1);
      if (bytes.length > MAX_METADATA_BYTES)
        throw new BadRequestException("Metadata exceeds 1 MiB.");
      if ("saml".equals(protocol) && form.getFirst("ssoUrl") != null) {
        if (form.getFirst("entityId") == null)
          throw new BadRequestException("SAML entity ID is required.");
        try {
          byte[] cert =
              CertificateFactory.getInstance("X.509")
                  .generateCertificate(new ByteArrayInputStream(bytes))
                  .getEncoded();
          return Map.of(
              "signingCertificate",
              Base64.getEncoder().encodeToString(cert),
              "idpEntityId",
              form.getFirst("entityId").asString(),
              "singleSignOnServiceUrl",
              NativeDelegatedConfig.httpsUrl(form.getFirst("ssoUrl").asString()));
        } catch (CertificateException e) {
          throw new BadRequestException("Invalid X.509 signing certificate.");
        }
      }
      return parse(factory, new String(bytes, StandardCharsets.UTF_8));
    }
  }

  private IdentityProviderFactory<?> factory(String type) {
    NativeDelegatedConfig.requireProtocol(type);
    return (IdentityProviderFactory<?>)
        session.getKeycloakSessionFactory().getProviderFactory(IdentityProvider.class, type);
  }

  private Map<String, String> parse(IdentityProviderFactory<?> factory, String document) {
    try {
      Map<String, String> config = factory.parseConfig(session, document);
      if (config == null || config.isEmpty()) throw new IllegalArgumentException();
      return config;
    } catch (RuntimeException e) {
      throw new BadRequestException("Invalid identity provider metadata.");
    }
  }

  @POST
  public Response create(IdentityProviderRepresentation request) {
    if (request == null || !NativeSetupLinks.alias(connectionId).equals(request.getAlias()))
      throw new BadRequestException("Use the provider alias issued with this invitation.");
    IdentityProviderRepresentation safe = NativeDelegatedConfig.provider(realm, request);
    // The database also enforces this stable ID if an administrator renames the provider.
    safe.setInternalId(connectionId);
    try {
      IdentityProviderModel desired = RepresentationToModel.toModel(realm, safe, session);
      IdentityProviderModel existing = session.identityProviders().getById(connectionId);
      if (existing != null) {
        if (owns(existing, safe.getAlias()) && sameSettings(existing, desired))
          return Response.noContent().build();
        throw ErrorResponse.exists("The connection already exists with different settings.");
      }
      reserveCreation();
      IdentityProviderModel provider = session.identityProviders().create(desired);
      if (!session
          .getProvider(OrganizationProvider.class)
          .addIdentityProvider(organization, provider))
        throw ErrorResponse.exists("Could not associate identity provider with the organization.");
      return created(
          ResourceType.IDENTITY_PROVIDER,
          provider.getAlias(),
          ModelToRepresentation.toBriefRepresentation(realm, provider));
    } catch (ModelDuplicateException e) {
      session.getTransactionManager().setRollbackOnly();
      throw ErrorResponse.exists("Identity provider alias already exists.");
    } catch (IllegalArgumentException e) {
      session.getTransactionManager().setRollbackOnly();
      throw new BadRequestException("Invalid identity provider configuration.");
    } catch (RuntimeException e) {
      session.getTransactionManager().setRollbackOnly();
      throw e;
    }
  }

  // Preserve an administrator's deletion even while the setup session is still valid.
  // Claim this connection once across nodes. Release the claim if its DB transaction rolls back.
  private void reserveCreation() {
    String key = "idp-wizard:" + realm.getId() + ":created:" + connectionId;
    var objects = session.singleUseObjects();
    if (!objects.putIfAbsent(key, NativeSetupLinks.SESSION_SECONDS))
      throw ErrorResponse.exists("This invitation has already created its connection.");
    session
        .getTransactionManager()
        .enlistAfterCompletion(
            new AbstractKeycloakTransaction() {
              @Override
              protected void commitImpl() {}

              @Override
              protected void rollbackImpl() {
                objects.remove(key);
              }
            });
  }

  @GET
  @Path("{alias}")
  public IdentityProviderRepresentation get(@PathParam("alias") String alias) {
    return ModelToRepresentation.toBriefRepresentation(realm, owned(alias));
  }

  @POST
  @Path("{alias}/mappers")
  public Response addMapper(
      @PathParam("alias") String alias, IdentityProviderMapperRepresentation request) {
    IdentityProviderMapperModel mapper = NativeDelegatedConfig.mapper(owned(alias), request);
    IdentityProviderMapperModel existing =
        session.identityProviders().getMapperByName(alias, mapper.getName());
    if (existing != null) {
      if (existing.getIdentityProviderMapper().equals(mapper.getIdentityProviderMapper())
          && existing.getConfig().equals(mapper.getConfig())) return Response.noContent().build();
      throw ErrorResponse.exists("The mapper already exists with different settings.");
    }
    try {
      mapper = session.identityProviders().createMapper(mapper);
    } catch (ModelDuplicateException e) {
      throw ErrorResponse.exists("Identity provider mapper already exists.");
    }
    return created(
        ResourceType.IDENTITY_PROVIDER_MAPPER,
        mapper.getId(),
        ModelToRepresentation.toRepresentation(mapper));
  }

  private IdentityProviderModel owned(String alias) {
    IdentityProviderModel provider = session.identityProviders().getById(connectionId);
    if (!owns(provider, alias)) throw new NotFoundException();
    return provider;
  }

  private boolean owns(IdentityProviderModel provider, String alias) {
    return provider != null
        && provider.isEnabled()
        && NativeSetupLinks.alias(connectionId).equals(alias)
        && alias.equals(provider.getAlias())
        && Set.of(organization.getId()).equals(provider.getOrganizationIds());
  }

  // Check the persisted model, including credentials and broker flows, without returning it.
  private static boolean sameSettings(IdentityProviderModel stored, IdentityProviderModel desired) {
    return desired.getProviderId().equals(stored.getProviderId())
        && Objects.equals(desired.getDisplayName(), stored.getDisplayName())
        && desired.getConfig().equals(stored.getConfig())
        && Objects.equals(desired.getFirstBrokerLoginFlowId(), stored.getFirstBrokerLoginFlowId())
        && Objects.equals(desired.getPostBrokerLoginFlowId(), stored.getPostBrokerLoginFlowId())
        && Objects.equals(desired.isTrustEmail(), stored.isTrustEmail())
        && Objects.equals(desired.isLinkOnly(), stored.isLinkOnly())
        && Objects.equals(desired.isHideOnLogin(), stored.isHideOnLogin())
        && Objects.equals(desired.isAuthenticateByDefault(), stored.isAuthenticateByDefault())
        && Objects.equals(desired.isStoreToken(), stored.isStoreToken())
        && Objects.equals(
            desired.isAddReadTokenRoleOnCreate(), stored.isAddReadTokenRoleOnCreate());
  }

  private Response created(ResourceType resource, String id, Object representation) {
    var uri = session.getContext().getUri();
    new SetupAdminEvent(realm, session, connectionId)
        .operation(OperationType.CREATE)
        .resource(resource)
        .resourcePath(uri, id)
        .representation(representation)
        .success();
    return Response.created(uri.getAbsolutePathBuilder().path(id).build()).build();
  }

  // The recipient has no Keycloak admin identity. Correlate writes with the original
  // issuance event without attributing them to the administrator who shared the link.
  private static final class SetupAdminEvent extends AdminEventBuilder {
    SetupAdminEvent(RealmModel realm, KeycloakSession session, String connectionId) {
      super(
          realm,
          null,
          session,
          session.getContext().getConnection().getRemoteAddr(),
          anonymousEvent());
      realm(realm)
          .authRealm(realm)
          .authIpAddress(session.getContext().getConnection().getRemoteAddr())
          .detail("setupConnectionId", connectionId);
    }

    private static AdminEvent anonymousEvent() {
      AdminEvent event = new AdminEvent();
      event.setAuthDetails(new AuthDetails());
      return event;
    }
  }
}
