/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState } from "react";

export type Language = "fr" | "en";

type TranslationKey =
  | "common.french"
  | "common.english"
  | "common.language"
  | "common.loadingSession"
  | "common.save"
  | "common.cancel"
  | "common.delete"
  | "auth.secureSpace"
  | "auth.title"
  | "auth.subtitle"
  | "auth.email"
  | "auth.password"
  | "auth.signIn"
  | "auth.requiredNotice"
  | "auth.loginImpossible"
  | "home.badge"
  | "home.titlePrefix"
  | "home.titleHighlight"
  | "home.subtitle"
  | "home.startChat"
  | "home.configure"
  | "home.featureMcpTitle"
  | "home.featureMcpText"
  | "home.featureLlmTitle"
  | "home.featureLlmText"
  | "home.featureSelfHostedTitle"
  | "home.featureSelfHostedText"
  | "settings.kicker"
  | "settings.title"
  | "settings.memberSubtitle"
  | "settings.adminSubtitle"
  | "settings.providers"
  | "settings.mcpServers"
  | "settings.account"
  | "settings.users"
  | "settings.quickStart"
  | "account.title"
  | "account.firstName"
  | "account.lastName"
  | "account.avatarUrl"
  | "account.appearance"
  | "account.dark"
  | "account.light"
  | "account.currentPassword"
  | "account.newPassword"
  | "account.currentPasswordPlaceholder"
  | "account.newPasswordPlaceholder"
  | "account.profileUpdated"
  | "pulse.title"
  | "pulse.subtitle"
  | "pulse.autoRefresh"
  | "pulse.scanNow"
  | "pulse.scanConnectors"
  | "pulse.noMetrics"
  | "pulse.aiProviders"
  | "pulse.aiProvidersDesc"
  | "pulse.aiProvidersEmpty"
  | "pulse.mcpConnectors"
  | "pulse.mcpConnectorsDesc"
  | "pulse.mcpConnectorsEmpty"
  | "pulse.aiTabHint"
  | "pulse.mcpTabHint"
  | "pulse.latency"
  | "pulse.lastCheck"
  | "pulse.assistedDiagnostic"
  | "pulse.predictiveSuggestions"
  | "pulse.viewPulse"
  | "pulse.items"
  | "pulse.item"
  | "sidebar.newChat"
  | "sidebar.searchPlaceholder"
  | "sidebar.noConversation"
  | "sidebar.noChatFound"
  | "sidebar.settings"
  | "sidebar.logout"
  | "sidebar.activeMcpServers"
  | "sidebar.pulseHealth"
  | "sidebar.ok"
  | "sidebar.slow"
  | "sidebar.failed"
  | "pulseNotifier.title"
  | "pulseNotifier.description"
  | "github.title"
  | "github.body";

const STORAGE_KEY = "tati-language";

const translations: Record<Language, Record<TranslationKey, string>> = {
  fr: {
    "common.french": "Français",
    "common.english": "English",
    "common.language": "Langue",
    "common.loadingSession": "Chargement de la session...",
    "common.save": "Enregistrer",
    "common.cancel": "Annuler",
    "common.delete": "Supprimer",
    "auth.secureSpace": "Espace sécurisé",
    "auth.title": "Connexion à TaTi",
    "auth.subtitle":
      "Retrouve tes connecteurs MCP, providers IA et workflows d’observabilité dans une interface unifiée.",
    "auth.email": "Email",
    "auth.password": "Mot de passe",
    "auth.signIn": "Se connecter",
    "auth.requiredNotice":
      "Connexion requise pour accéder aux conversations, paramètres, Pulse et connecteurs configurés.",
    "auth.loginImpossible": "Connexion impossible",
    "home.badge": "Plateforme MCP open source · v0.1",
    "home.titlePrefix": "Un point d'entrée unique",
    "home.titleHighlight": "pour vos outils data",
    "home.subtitle":
      "Interrogez Dagster, OpenMetadata, DBT, PostgreSQL et plus encore en langage naturel. Multi-LLM, 100% self-hosted, extensible via le protocole MCP.",
    "home.startChat": "Démarrer une conversation",
    "home.configure": "Configurer",
    "home.featureMcpTitle": "MCP natif",
    "home.featureMcpText": "Connecte n'importe quel serveur MCP via stdio ou Streamable HTTP.",
    "home.featureLlmTitle": "Multi-LLM",
    "home.featureLlmText": "Claude, OpenAI, Mistral ou Ollama en local — au choix par session.",
    "home.featureSelfHostedTitle": "Self-hosted",
    "home.featureSelfHostedText": "Docker Compose, vos données ne sortent jamais de votre infra.",
    "settings.kicker": "Centre de contrôle",
    "settings.title": "Paramètres",
    "settings.memberSubtitle": "Gère ici tes informations personnelles.",
    "settings.adminSubtitle":
      "Configure tes providers IA (Claude, GPT, Mistral, Ollama…) et tes serveurs MCP.",
    "settings.providers": "Providers IA",
    "settings.mcpServers": "Serveurs MCP",
    "settings.account": "Mon compte",
    "settings.users": "Utilisateurs",
    "settings.quickStart": "Démarrage rapide",
    "account.title": "Mon compte",
    "account.firstName": "Prénom",
    "account.lastName": "Nom",
    "account.avatarUrl": "Photo de profil (URL)",
    "account.appearance": "Apparence",
    "account.dark": "Sombre",
    "account.light": "Clair",
    "account.currentPassword": "Mot de passe actuel",
    "account.newPassword": "Nouveau mot de passe",
    "account.currentPasswordPlaceholder": "Requis pour changer le mot de passe",
    "account.newPasswordPlaceholder": "Laisser vide si inchangé",
    "account.profileUpdated": "Profil mis à jour",
    "pulse.title": "TaTi Pulse",
    "pulse.subtitle":
      "Surveillance active des MCP et providers IA : latence, santé, diagnostic et actions suggérées.",
    "pulse.autoRefresh":
      "Actualisation auto : affichage toutes les 30 s · scan complet toutes les 3 min (onglet ouvert).",
    "pulse.scanNow": "Scanner maintenant",
    "pulse.scanConnectors": "Scanner les connecteurs",
    "pulse.noMetrics":
      "Aucune mesure pour le moment. Lance un scan Pulse pour initialiser le dashboard.",
    "pulse.aiProviders": "Providers IA",
    "pulse.aiProvidersDesc":
      "Surveillance des providers LLM configurés : disponibilité, latence API et stabilité.",
    "pulse.aiProvidersEmpty": "Aucune mesure provider IA pour le moment.",
    "pulse.mcpConnectors": "Connecteurs MCP",
    "pulse.mcpConnectorsDesc":
      "Suivi des serveurs MCP actifs : initialisation, outils exposés, erreurs et temps de réponse.",
    "pulse.mcpConnectorsEmpty": "Aucune mesure connecteur MCP pour le moment.",
    "pulse.aiTabHint": "Latence et santé des modèles IA.",
    "pulse.mcpTabHint": "État des serveurs et outils MCP.",
    "pulse.latency": "latence",
    "pulse.lastCheck": "dernier check",
    "pulse.assistedDiagnostic": "Diagnostic assisté",
    "pulse.predictiveSuggestions": "Suggestions prédictives",
    "pulse.viewPulse": "Voir Pulse",
    "pulse.items": "éléments",
    "pulse.item": "élément",
    "sidebar.newChat": "Nouveau chat",
    "sidebar.searchPlaceholder": "Rechercher un chat...",
    "sidebar.noConversation": "Aucune conversation",
    "sidebar.noChatFound": "Aucun chat trouvé",
    "sidebar.settings": "Paramètres",
    "sidebar.logout": "Déconnexion",
    "sidebar.activeMcpServers": "serveurs MCP actifs",
    "sidebar.pulseHealth": "Santé Pulse",
    "sidebar.ok": "OK",
    "sidebar.slow": "lent",
    "sidebar.failed": "failed",
    "pulseNotifier.title": "Incident Pulse détecté",
    "pulseNotifier.description": "Un connecteur vient de passer en Failed.",
    "github.title": "Étoilez-nous sur GitHub",
    "github.body":
      "Contribuez avec une étoile pour aider les équipes data et ops à découvrir TaTi.",
  },
  en: {
    "common.french": "Français",
    "common.english": "English",
    "common.language": "Language",
    "common.loadingSession": "Loading session...",
    "common.save": "Save",
    "common.cancel": "Cancel",
    "common.delete": "Delete",
    "auth.secureSpace": "Secure workspace",
    "auth.title": "Sign in to TaTi",
    "auth.subtitle":
      "Access your MCP connectors, AI providers, and observability workflows from one unified interface.",
    "auth.email": "Email",
    "auth.password": "Password",
    "auth.signIn": "Sign in",
    "auth.requiredNotice":
      "Sign in is required to access conversations, settings, Pulse, and configured connectors.",
    "auth.loginImpossible": "Unable to sign in",
    "home.badge": "Open source MCP platform · v0.1",
    "home.titlePrefix": "One entry point",
    "home.titleHighlight": "for your data tools",
    "home.subtitle":
      "Query Dagster, OpenMetadata, DBT, PostgreSQL and more in natural language. Multi-LLM, 100% self-hosted, extensible through the MCP protocol.",
    "home.startChat": "Start a conversation",
    "home.configure": "Configure",
    "home.featureMcpTitle": "Native MCP",
    "home.featureMcpText": "Connect any MCP server through stdio or Streamable HTTP.",
    "home.featureLlmTitle": "Multi-LLM",
    "home.featureLlmText": "Claude, OpenAI, Mistral or local Ollama — choose per session.",
    "home.featureSelfHostedTitle": "Self-hosted",
    "home.featureSelfHostedText": "Docker Compose, your data never leaves your infrastructure.",
    "settings.kicker": "Control center",
    "settings.title": "Settings",
    "settings.memberSubtitle": "Manage your personal information here.",
    "settings.adminSubtitle":
      "Configure your AI providers (Claude, GPT, Mistral, Ollama…) and MCP servers.",
    "settings.providers": "AI Providers",
    "settings.mcpServers": "MCP Servers",
    "settings.account": "My account",
    "settings.users": "Users",
    "settings.quickStart": "Quick start",
    "account.title": "My account",
    "account.firstName": "First name",
    "account.lastName": "Last name",
    "account.avatarUrl": "Profile photo (URL)",
    "account.appearance": "Appearance",
    "account.dark": "Dark",
    "account.light": "Light",
    "account.currentPassword": "Current password",
    "account.newPassword": "New password",
    "account.currentPasswordPlaceholder": "Required to change your password",
    "account.newPasswordPlaceholder": "Leave empty to keep unchanged",
    "account.profileUpdated": "Profile updated",
    "pulse.title": "TaTi Pulse",
    "pulse.subtitle":
      "Active monitoring for MCP connectors and AI providers: latency, health, diagnostics, and suggested actions.",
    "pulse.autoRefresh":
      "Auto refresh: display every 30s · full scan every 3 min while this tab is open.",
    "pulse.scanNow": "Scan now",
    "pulse.scanConnectors": "Scan connectors",
    "pulse.noMetrics": "No metrics yet. Run a Pulse scan to initialize the dashboard.",
    "pulse.aiProviders": "AI Providers",
    "pulse.aiProvidersDesc":
      "Monitor configured LLM providers: availability, API latency, and stability.",
    "pulse.aiProvidersEmpty": "No AI provider metrics yet.",
    "pulse.mcpConnectors": "MCP Connectors",
    "pulse.mcpConnectorsDesc":
      "Track active MCP servers: initialization, exposed tools, errors, and response time.",
    "pulse.mcpConnectorsEmpty": "No MCP connector metrics yet.",
    "pulse.aiTabHint": "Latency and health for AI models.",
    "pulse.mcpTabHint": "Server and MCP tool status.",
    "pulse.latency": "latency",
    "pulse.lastCheck": "last check",
    "pulse.assistedDiagnostic": "Assisted diagnostic",
    "pulse.predictiveSuggestions": "Predictive suggestions",
    "pulse.viewPulse": "View Pulse",
    "pulse.items": "items",
    "pulse.item": "item",
    "sidebar.newChat": "New chat",
    "sidebar.searchPlaceholder": "Search a chat...",
    "sidebar.noConversation": "No conversation",
    "sidebar.noChatFound": "No chat found",
    "sidebar.settings": "Settings",
    "sidebar.logout": "Log out",
    "sidebar.activeMcpServers": "active MCP servers",
    "sidebar.pulseHealth": "Pulse health",
    "sidebar.ok": "OK",
    "sidebar.slow": "slow",
    "sidebar.failed": "failed",
    "pulseNotifier.title": "Pulse incident detected",
    "pulseNotifier.description": "A connector just switched to Failed.",
    "github.title": "Star us on GitHub",
    "github.body": "Give us a star to help data and ops teams discover TaTi.",
  },
};

interface LanguageContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: TranslationKey) => string;
}

const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);

function applyLanguage(language: Language) {
  document.documentElement.lang = language;
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<Language>("fr");

  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    const initial: Language = stored === "en" || stored === "fr" ? stored : "fr";
    setLanguageState(initial);
    applyLanguage(initial);
  }, []);

  const setLanguage = (next: Language) => {
    setLanguageState(next);
    applyLanguage(next);
    localStorage.setItem(STORAGE_KEY, next);
  };

  const value = useMemo(
    () => ({
      language,
      setLanguage,
      t: (key: TranslationKey) => translations[language][key] ?? key,
    }),
    [language],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error("useI18n must be used within LanguageProvider");
  return ctx;
}
