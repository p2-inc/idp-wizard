package io.phasetwo.wizard;

import jakarta.ws.rs.BadRequestException;
import jakarta.ws.rs.core.Response;
import java.net.URI;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.keycloak.common.util.PemUtils;
import org.keycloak.models.AuthenticationFlowModel;
import org.keycloak.models.IdentityProviderMapperModel;
import org.keycloak.models.IdentityProviderModel;
import org.keycloak.models.OrganizationModel;
import org.keycloak.models.RealmModel;
import org.keycloak.models.utils.DefaultAuthenticationFlows;
import org.keycloak.representations.idm.IdentityProviderMapperRepresentation;
import org.keycloak.representations.idm.IdentityProviderRepresentation;
import org.keycloak.services.ErrorResponse;

/** Builds the subset of Keycloak broker configuration an SSO delegate can control. */
final class NativeDelegatedConfig {
  private NativeDelegatedConfig() {}

  private static final Set<String> PROFILE_ATTRIBUTES =
      Set.of("username", "email", "firstName", "lastName", "idpUsername");

  static void requireProtocol(String type) {
    if (!"saml".equals(type) && !"oidc".equals(type))
      throw new BadRequestException("A SAML or OIDC identity provider is required.");
  }

  static String httpsUrl(String value) {
    try {
      URI uri = URI.create(required(value, "URL"));
      if ("https".equalsIgnoreCase(uri.getScheme())
          && uri.getHost() != null
          && uri.getPort() <= 65535
          && uri.getRawUserInfo() == null
          && uri.getRawFragment() == null) return value;
    } catch (IllegalArgumentException e) {
      throw new BadRequestException("Invalid identity provider URL.");
    }
    throw new BadRequestException(
        "Use an HTTPS identity provider URL without credentials or a fragment.");
  }

  static AuthenticationFlowModel requireFirstBrokerLoginFlow(RealmModel realm) {
    // A customer-controlled IdP must prove ownership before linking an existing local account.
    AuthenticationFlowModel flow = realm.getFirstBrokerLoginFlow();
    if (flow == null
        || !flow.isBuiltIn()
        || !DefaultAuthenticationFlows.FIRST_BROKER_LOGIN_FLOW.equals(flow.getAlias()))
      throw ErrorResponse.error(
          "Delegated setup requires the built-in first broker login flow.",
          Response.Status.CONFLICT);
    return flow;
  }

  static IdentityProviderRepresentation provider(
      RealmModel realm, IdentityProviderRepresentation request) {
    if (request == null || request.getConfig() == null)
      throw new BadRequestException("Configuration is required.");
    String type = request.getProviderId();
    requireProtocol(type);
    if (!required(request.getAlias(), "Alias").matches("[A-Za-z0-9][A-Za-z0-9._-]{0,254}"))
      throw new BadRequestException("Invalid identity provider alias.");
    AuthenticationFlowModel flow = requireFirstBrokerLoginFlow(realm);
    Map<String, String> input = request.getConfig();
    Map<String, String> config = new HashMap<>();
    if ("saml".equals(type)) {
      config.put("singleSignOnServiceUrl", httpsUrl(input.get("singleSignOnServiceUrl")));
      String certificates = required(input.get("signingCertificate"), "SAML signing certificate");
      try {
        for (String certificate : certificates.split(",", -1))
          if (PemUtils.decodeCertificate(certificate) == null) throw new IllegalArgumentException();
      } catch (RuntimeException e) {
        throw new BadRequestException("Invalid X.509 signing certificate.");
      }
      config.put("signingCertificate", certificates);
      config.put("idpEntityId", required(input.get("idpEntityId"), "SAML entity ID"));
      copy(
          input,
          config,
          "nameIDPolicyFormat",
          "wantAuthnRequestsSigned",
          "postBindingAuthnRequest",
          "postBindingLogout",
          "postBindingResponse",
          "encryptionPublicKey",
          "addExtensionsElementWithKeyInfo");
      if ("false".equals(input.get("enabledFromMetadata")))
        throw new BadRequestException("SAML metadata has expired.");
      copyUrls(input, config, "singleLogoutServiceUrl");
    } else {
      config.putAll(oidcEndpoints(input));
      config.put("clientId", required(input.get("clientId"), "OIDC client ID"));
      String method = input.getOrDefault("clientAuthMethod", "client_secret_post");
      if (!"client_secret_post".equals(method) && !"client_secret_basic".equals(method))
        throw new BadRequestException("Setup links support OIDC client secret authentication.");
      config.put("clientAuthMethod", method);
      config.put("clientSecret", required(input.get("clientSecret"), "OIDC client secret"));
      config.put("useJwksUrl", "true");
    }
    config.put("validateSignature", "true");
    config.put("showInAccountConsole", "WHEN_LINKED");
    config.put("syncMode", "IMPORT");
    config.put(OrganizationModel.HIDE_IDP_ON_LOGIN_WHEN_ORGANIZATION_UNKNOWN, "true");
    IdentityProviderRepresentation safe = new IdentityProviderRepresentation();
    safe.setAlias(request.getAlias());
    safe.setDisplayName(request.getDisplayName());
    safe.setProviderId(type);
    safe.setEnabled(true);
    safe.setFirstBrokerLoginFlowAlias(flow.getAlias());
    safe.setConfig(config);
    return safe;
  }

  static Map<String, String> oidcEndpoints(Map<String, String> input) {
    Map<String, String> endpoints = new HashMap<>();
    for (String key : Set.of("issuer", "authorizationUrl", "tokenUrl", "jwksUrl"))
      endpoints.put(key, httpsUrl(required(input.get(key), key)));
    copyUrls(input, endpoints, "userInfoUrl", "logoutUrl", "tokenIntrospectionUrl");
    return endpoints;
  }

  static IdentityProviderMapperModel mapper(
      IdentityProviderModel provider, IdentityProviderMapperRepresentation request) {
    if (request == null
        || request.getConfig() == null
        || (request.getIdentityProviderAlias() != null
            && !provider.getAlias().equals(request.getIdentityProviderAlias())))
      throw new BadRequestException("Invalid mapper.");
    Map<String, String> input = request.getConfig();
    Map<String, String> config = new HashMap<>();
    String protocol = provider.getProviderId();
    String type = request.getIdentityProviderMapper();
    if ((protocol + "-user-attribute-idp-mapper").equals(type)) {
      String attr = required(input.get("user.attribute"), "Profile attribute");
      if (!PROFILE_ATTRIBUTES.contains(attr))
        throw new BadRequestException("Unsupported profile attribute.");
      config.put("user.attribute", attr);
      if ("oidc".equals(protocol)) config.put("claim", required(input.get("claim"), "OIDC claim"));
      else {
        if (Objects.toString(input.get("attribute.name"), "").isBlank()
            && Objects.toString(input.get("attribute.friendly.name"), "").isBlank())
          throw new BadRequestException("A SAML attribute name or friendly name is required.");
        copy(input, config, "attribute.name", "attribute.friendly.name");
      }
    } else if ((protocol + "-username-idp-mapper").equals(type)) {
      config.put("template", required(input.get("template"), "Username template"));
      config.put("target", "LOCAL");
    } else throw new BadRequestException("Unsupported identity provider mapper.");
    config.put("syncMode", "IMPORT");
    IdentityProviderMapperModel mapper = new IdentityProviderMapperModel();
    mapper.setIdentityProviderAlias(provider.getAlias());
    mapper.setIdentityProviderMapper(type);
    mapper.setName(required(request.getName(), "Mapper name"));
    mapper.setConfig(config);
    return mapper;
  }

  private static void copyUrls(Map<String, String> from, Map<String, String> to, String... keys) {
    for (String key : keys)
      if (from.get(key) != null && !from.get(key).isBlank()) to.put(key, httpsUrl(from.get(key)));
  }

  private static void copy(Map<String, String> from, Map<String, String> to, String... keys) {
    for (String key : keys) if (from.get(key) != null) to.put(key, from.get(key));
  }

  private static String required(String value, String name) {
    if (value == null || value.isBlank()) throw new BadRequestException(name + " is required.");
    return value;
  }
}
