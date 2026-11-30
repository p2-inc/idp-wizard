package io.phasetwo.wizard;

import com.google.common.hash.Hashing;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.HeaderParam;
import jakarta.ws.rs.NotFoundException;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.WebApplicationException;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;
import org.keycloak.common.util.SecretGenerator;
import org.keycloak.common.util.Time;
import org.keycloak.events.admin.OperationType;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.ModelException;
import org.keycloak.models.OrganizationModel;
import org.keycloak.models.RealmModel;
import org.keycloak.organization.OrganizationProvider;
import org.keycloak.services.resources.admin.AdminEventBuilder;
import org.keycloak.services.resources.admin.fgap.AdminPermissionEvaluator;
import org.keycloak.services.util.CacheControlUtil;
import org.keycloak.urls.UrlType;

/** A single-use invitation opens a short-lived session for one organization and one IdP. */
@Produces(MediaType.APPLICATION_JSON)
public class NativeSetupLinks {
  private static final int INVITATION_SECONDS = 24 * 60 * 60;
  static final int SESSION_SECONDS = 60 * 60;
  private final KeycloakSession session;
  private final RealmModel realm;

  NativeSetupLinks(KeycloakSession session) {
    this.session = session;
    this.realm = session.getContext().getRealm();
    CacheControlUtil.noBackButtonCacheControlHeader(session);
  }

  Response issue(String orgId, AdminPermissionEvaluator permissions, AdminEventBuilder adminEvent) {
    permissions.realm().requireManageIdentityProviders();
    OrganizationModel org = organization(orgId);
    permissions.orgs().requireView(org);
    NativeDelegatedConfig.requireFirstBrokerLoginFlow(realm);
    long expiresAt = Time.currentTimeSeconds() + INVITATION_SECONDS;
    String connectionId = UUID.randomUUID().toString();
    String ticket = randomToken();
    session
        .singleUseObjects()
        .put(
            key("ticket", ticket), INVITATION_SECONDS, grant(org.getId(), connectionId, expiresAt));
    URI url =
        session
            .getContext()
            .getUri(UrlType.FRONTEND)
            .getBaseUriBuilder()
            .path("realms")
            .segment(realm.getName())
            .path("wizard/")
            .queryParam("org_id", org.getId())
            .fragment("setup=" + ticket)
            .build();
    adminEvent
        .operation(OperationType.CREATE)
        .resource("WIZARD_SETUP_LINK")
        .resourcePath(session.getContext().getUri())
        .detail("setupConnectionId", connectionId)
        .success();
    return Response.status(Response.Status.CREATED)
        .entity(Map.of("url", url.toString(), "expiresAt", expiresAt))
        .build();
  }

  @POST
  @Path("exchange")
  @Consumes(MediaType.APPLICATION_JSON)
  public Map<String, Object> exchange(Map<String, String> request) {
    String ticket = request == null ? null : request.get("ticket");
    // Only one caller can redeem the invitation, including across Keycloak nodes.
    Map<String, String> invitation = session.singleUseObjects().remove(key("ticket", ticket));
    long now = Time.currentTimeSeconds();
    long expiresAt = Math.min(expiration(invitation), now + SESSION_SECONDS);
    if (expiresAt <= now) throw unauthorized();
    OrganizationModel org = organization(invitation.get("organization"));
    String connectionId = invitation.get("connection");
    String token = randomToken();
    session
        .singleUseObjects()
        .put(key("session", token), expiresAt - now, grant(org.getId(), connectionId, expiresAt));
    return Map.of(
        "sessionToken",
        token,
        "organizationId",
        org.getId(),
        "organizationName",
        org.getName(),
        "alias",
        alias(connectionId),
        "expiresAt",
        expiresAt);
  }

  @Path("identity-providers")
  public NativeSetupIdentityProviders providers(@HeaderParam("X-Wizard-Session") String token) {
    Map<String, String> invite = session.singleUseObjects().get(key("session", token));
    if (expiration(invite) <= Time.currentTimeSeconds()) throw unauthorized();
    OrganizationModel org = organization(invite.get("organization"));
    session.getContext().setOrganization(org);
    return new NativeSetupIdentityProviders(session, org, invite.get("connection"));
  }

  static String alias(String id) {
    return "sso-" + id;
  }

  private OrganizationModel organization(String id) {
    OrganizationProvider organizations = session.getProvider(OrganizationProvider.class);
    if (!realm.isEnabled() || organizations == null || !organizations.isEnabled())
      throw new NotFoundException();
    try {
      OrganizationModel org = organizations.getById(id);
      if (org == null || !org.isEnabled()) throw new NotFoundException();
      return org;
    } catch (ModelException e) {
      // Keycloak throws for an organization belonging to another realm.
      throw new NotFoundException();
    }
  }

  private String key(String kind, String token) {
    if (token == null || !token.matches("[0-9a-fA-F]{64}")) throw unauthorized();
    return "idp-wizard:"
        + realm.getId()
        + ":"
        + kind
        + ":"
        + Hashing.sha256().hashString(token, StandardCharsets.US_ASCII);
  }

  private static String randomToken() {
    return SecretGenerator.getInstance().randomBytesHex(32);
  }

  private static Map<String, String> grant(String orgId, String connectionId, long expiresAt) {
    return Map.of(
        "organization", orgId, "connection", connectionId, "expiresAt", Long.toString(expiresAt));
  }

  private static long expiration(Map<String, String> grant) {
    if (grant == null) throw unauthorized();
    return Long.parseLong(grant.get("expiresAt"));
  }

  private static WebApplicationException unauthorized() {
    return new WebApplicationException(
        "The setup link or session is invalid or expired.", Response.Status.UNAUTHORIZED);
  }
}
