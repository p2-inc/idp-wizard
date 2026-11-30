package io.phasetwo.wizard;

import com.google.auto.service.AutoService;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.NotFoundException;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.RealmModel;
import org.keycloak.organization.admin.resource.OrganizationsResource;
import org.keycloak.services.resource.RealmResourceProvider;
import org.keycloak.services.resources.admin.AdminEventBuilder;
import org.keycloak.services.resources.admin.ext.AdminRealmResourceProvider;
import org.keycloak.services.resources.admin.ext.AdminRealmResourceProviderFactory;
import org.keycloak.services.resources.admin.fgap.AdminPermissionEvaluator;

/** Native organization operations invoked with the caller's Keycloak admin permissions. */
@AutoService(AdminRealmResourceProviderFactory.class)
public class NativeWizardAdminProvider
    implements AdminRealmResourceProviderFactory, AdminRealmResourceProvider {
  @Override
  public String getId() {
    return WizardResourceProviderFactory.ID;
  }

  @Override
  public AdminRealmResourceProvider create(KeycloakSession session) {
    return this;
  }

  @Override
  public Object getResource(
      KeycloakSession session,
      RealmModel realm,
      AdminPermissionEvaluator permissions,
      AdminEventBuilder adminEvent) {
    var factory =
        session
            .getKeycloakSessionFactory()
            .getProviderFactory(RealmResourceProvider.class, getId());
    if (!(factory instanceof WizardResourceProviderFactory)
        || !((WizardResourceProviderFactory) factory).usesNativeOrganizations()) {
      throw new NotFoundException();
    }
    return new NativeOrganizations(
        session,
        permissions,
        adminEvent,
        WizardResourceProviderFactory.VERSION_V2.equals(
            ((WizardResourceProviderFactory) factory).resolveVersion(realm)));
  }

  public static final class NativeOrganizations {
    private final KeycloakSession session;
    private final AdminPermissionEvaluator permissions;
    private final AdminEventBuilder adminEvent;
    private final boolean setupLinksEnabled;

    NativeOrganizations(
        KeycloakSession session,
        AdminPermissionEvaluator permissions,
        AdminEventBuilder adminEvent,
        boolean setupLinksEnabled) {
      this.session = session;
      this.permissions = permissions;
      this.adminEvent = adminEvent;
      this.setupLinksEnabled = setupLinksEnabled;
    }

    @GET
    @Path("permissions")
    public Response permissions() {
      permissions.realm().requireManageIdentityProviders();
      return Response.noContent().header("Cache-Control", "no-store").build();
    }

    @POST
    @Path("organizations/{orgId}/setup-links")
    @Produces(MediaType.APPLICATION_JSON)
    public Response issueSetupLink(@PathParam("orgId") String id) {
      if (!setupLinksEnabled) throw new NotFoundException();
      return new NativeSetupLinks(session).issue(id, permissions, adminEvent);
    }

    @Path("organizations/{orgId}")
    public NativeOrganizationResource organization(@PathParam("orgId") String id) {
      // The native locator authorizes access and sets the organization on the request.
      var organization = new OrganizationsResource(session, permissions, adminEvent).get(id);
      return new NativeOrganizationResource(
          session, organization.identityProvider(), permissions, adminEvent);
    }
  }

  @Override
  public void init(org.keycloak.Config.Scope config) {}

  @Override
  public void postInit(org.keycloak.models.KeycloakSessionFactory factory) {}

  @Override
  public void close() {}
}
