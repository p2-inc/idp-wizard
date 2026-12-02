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
import java.util.HashMap;
import java.util.Map;
import org.keycloak.models.IdentityProviderModel;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.OrganizationModel;
import org.keycloak.organization.admin.resource.OrganizationIdentityProvidersResource;
import org.keycloak.representations.idm.IdentityProviderMapperRepresentation;
import org.keycloak.representations.idm.IdentityProviderRepresentation;
import org.keycloak.services.ErrorResponse;
import org.keycloak.services.resources.admin.AdminEventBuilder;
import org.keycloak.services.resources.admin.IdentityProvidersResource;
import org.keycloak.services.resources.admin.fgap.AdminPermissionEvaluator;

@Consumes(MediaType.APPLICATION_JSON)
@Produces(MediaType.APPLICATION_JSON)
public class NativeOrganizationResource {
  private final KeycloakSession session;
  private final OrganizationIdentityProvidersResource links;
  private final AdminPermissionEvaluator permissions;
  private final AdminEventBuilder adminEvent;

  NativeOrganizationResource(
      KeycloakSession session,
      OrganizationIdentityProvidersResource links,
      AdminPermissionEvaluator permissions,
      AdminEventBuilder adminEvent) {
    this.session = session;
    this.links = links;
    this.permissions = permissions;
    this.adminEvent = adminEvent;
  }

  private IdentityProvidersResource providers() {
    return new IdentityProvidersResource(
        session.getContext().getRealm(), session, permissions, adminEvent);
  }

  @GET
  @Path("permissions")
  public Map<String, Boolean> permissions() {
    return Map.of(
        "manageIdentityProviders",
        permissions.realm().canManageIdentityProviders()
            && permissions.orgs().canManage(session.getContext().getOrganization()));
  }

  @POST
  @Path("identity-providers")
  public Response create(IdentityProviderRepresentation provider) {
    permissions.orgs().requireManage(session.getContext().getOrganization());
    if (provider == null) throw new BadRequestException("An identity provider is required.");
    // Native discovery shows the IdP only after resolving its organization.
    provider.setHideOnLogin(false);
    if (provider.getConfig() == null) provider.setConfig(new HashMap<>());
    provider.getConfig().put(OrganizationModel.HIDE_IDP_ON_LOGIN_WHEN_ORGANIZATION_UNKNOWN, "true");
    Response created = providers().create(provider);
    if (created.getStatus() != Response.Status.CREATED.getStatusCode()) return created;
    // Both operations run in the same native Keycloak transaction. A failed association
    // must never leave a realm-wide provider behind.
    try (Response linked = links.addIdentityProvider(provider.getInternalId())) {
      if (linked.getStatus() != Response.Status.NO_CONTENT.getStatusCode()) {
        session.getTransactionManager().setRollbackOnly();
        return Response.fromResponse(linked).build();
      }
      return created;
    } catch (RuntimeException e) {
      session.getTransactionManager().setRollbackOnly();
      throw e;
    }
  }

  @GET
  @Path("identity-providers/{alias}")
  public IdentityProviderRepresentation get(@PathParam("alias") String alias) {
    return links.getIdentityProvider(alias);
  }

  @POST
  @Path("identity-providers/{alias}/mappers")
  public Response addMapper(
      @PathParam("alias") String alias, IdentityProviderMapperRepresentation mapper) {
    OrganizationModel organization = session.getContext().getOrganization();
    permissions.orgs().requireManage(organization);
    permissions.realm().requireManageIdentityProviders();
    IdentityProviderModel provider = session.identityProviders().getByAlias(alias);
    if (provider == null || !provider.isLinkedToOrganization(organization.getId())) {
      throw new NotFoundException();
    }
    if (provider.getOrganizationIds().size() > 1) {
      throw ErrorResponse.exists("Manage mappers for a shared identity provider in the realm.");
    }
    if (mapper == null) throw new BadRequestException("An identity provider mapper is required.");
    return providers().getIdentityProvider(provider.getInternalId()).addMapper(mapper);
  }
}
