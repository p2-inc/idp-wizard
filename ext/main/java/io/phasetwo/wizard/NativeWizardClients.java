package io.phasetwo.wizard;

import jakarta.ws.rs.core.UriBuilder;
import java.util.HashSet;
import java.util.function.BiFunction;
import org.keycloak.models.ClientModel;
import org.keycloak.models.ClientScopeModel;
import org.keycloak.models.Constants;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.KeycloakSessionFactory;
import org.keycloak.models.RealmModel;
import org.keycloak.models.dblock.DBLockProvider;
import org.keycloak.models.utils.KeycloakModelUtils;
import org.keycloak.models.utils.PostMigrationEvent;
import org.keycloak.services.managers.RealmManager;

/** Initializes the wizard's OIDC client on deployments using Keycloak's organization Admin API. */
final class NativeWizardClients {
  private final BiFunction<RealmModel, KeycloakSession, ClientModel> createRealmWizardClient;

  NativeWizardClients(
      BiFunction<RealmModel, KeycloakSession, ClientModel> createRealmWizardClient) {
    this.createRealmWizardClient = createRealmWizardClient;
  }

  void register(KeycloakSessionFactory factory) {
    factory.register(
        event -> {
          if (event instanceof RealmModel.RealmPostCreateEvent) {
            RealmModel.RealmPostCreateEvent created = (RealmModel.RealmPostCreateEvent) event;
            configureClient(created.getCreatedRealm(), created.getKeycloakSession());
          } else if (event instanceof PostMigrationEvent) {
            configureExistingRealms(factory);
          }
        });
  }

  private void configureExistingRealms(KeycloakSessionFactory factory) {
    KeycloakModelUtils.runJobInTransaction(
        factory,
        session -> {
          DBLockProvider lock = session.getProvider(DBLockProvider.class);
          lock.waitForLock(DBLockProvider.Namespace.KEYCLOAK_BOOT);
          try {
            // Commit new clients before another starting node can inspect these realms.
            KeycloakModelUtils.runJobInTransaction(factory, this::configureAllClients);
          } finally {
            lock.releaseLock();
          }
        });
  }

  private void configureAllClients(KeycloakSession session) {
    session
        .realms()
        .getRealmsStream()
        .forEach(
            realm -> {
              session.getContext().setRealm(realm);
              configureClient(realm, session);
            });
  }

  private void configureClient(RealmModel realm, KeycloakSession session) {
    ClientModel client =
        session
            .clients()
            .getClientByClientId(realm, WizardResourceProviderFactory.CONFIG_CLIENT_ID);
    if (client == null) client = createRealmWizardClient.apply(realm, session);
    normalizeWizardPaths(realm, client);

    // Promote a previously optional scope so existing wizard sign-in links request an admin token.
    ClientScopeModel optional =
        client.getClientScopes(false).get(Constants.KEYCLOAK_ADMIN_API_SCOPE);
    if (optional != null) client.removeClientScope(optional);
    new RealmManager(session).setupAdminApiClientScope(realm, client);
  }

  private void normalizeWizardPaths(RealmModel realm, ClientModel client) {
    String oldPath = "/realms/" + realm.getName() + "/wizard/";
    String path =
        UriBuilder.fromPath("/realms/{realm}/wizard/").build(realm.getName()).toASCIIString();
    if (oldPath.equals(path)) return;
    // Only update the generated defaults. Deployments may register additional redirect URLs.
    if (oldPath.equals(client.getBaseUrl())) client.setBaseUrl(path);
    var redirects = new HashSet<>(client.getRedirectUris());
    if (redirects.remove(oldPath + "*")) {
      redirects.add(path + "*");
      client.setRedirectUris(redirects);
    }
  }
}
