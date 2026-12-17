/**
 * Gom các service thành một điểm import duy nhất.
 */
const cache = require("./cache");
const cacheMonitoring = require("./cacheMonitoring");
const user = require("./user");
const userPresence = require("./userPresence");
const auth = require("./auth");
const passkeys = require("./passkeys");
const config = require("./config");
const view = require("./view");
const fragments = require("./fragments");
const email = require("./email");
const totp = require("./totp");
const backup = require("./backup");
const backupOffsite = require("./backupOffsite");
const backupVerification = require("./backupVerification");
const cron = require("./cron");
const realtimeCluster = require("./realtimeCluster");
const realtime = require("./realtime");
const notification = require("./notification");
const notificationPreferences = require("./notificationPreferences");
const telegram = require("./telegram");
const tmproxy = require("./tmproxy");
const logger = require("./logger");
const audit = require("./audit");
const maintenancePolicy = require("./maintenancePolicy");
const siteSettings = require("./siteSettings");
const customCode = require("./customCode");
const analytics = require("./analytics");
const cleanup = require("./cleanup");
const emailTemplates = require("./emailTemplates");
const systemAlerts = require("./systemAlerts");
const systemHealth = require("./systemHealth");
const sloCapacity = require("./sloCapacity");
const cspReports = require("./cspReports");
const disasterRecovery = require("./disasterRecovery");
const releaseSmoke = require("./releaseSmoke");
const systemTasks = require("./systemTasks");
const tasks = require("./tasks");
const systemUpdates = require("./systemUpdates");
const userActivity = require("./userActivity");
const globalSearch = require("./globalSearch");
const accountControl = require("./accountControl");
const permissionEngine = require("./permissionEngine");
const eventBus = require("./eventBus");
const jobQueue = require("./jobQueue");
const migrations = require("./migrations");
const featureFlags = require("./featureFlags");
const incidents = require("./incidents");
const securityDefense = require("./securityDefense");
const cloudflareDefense = require("./cloudflareDefense");
const storage = require("./storage");
const storageManagement = require("./storageManagement");
storageManagement.init();
const retention = require("./retention");
const moduleRegistry = require("./moduleRegistry");
const repairTools = require("./repairTools");
const moduleAutoRecovery = require("./moduleAutoRecovery");
const addons = require("./addons/native");

module.exports = {
  cache,
  cacheMonitoring,
  user,
  userPresence,
  commerce: require("./commerce"),
  walletDeposits: require("./walletDeposits"),
  wallet: require("./wallet"),
  auth,
  socialLogin: require("./socialLogin"),
  loginMethodsSettings: require("./loginMethodsSettings"),
  loginCaptcha: require("./loginCaptcha"),
  nativeCaptcha: require("./nativeCaptcha"),
  telegramLogin: require("./telegramLogin"),
  passkeys,
  loginSecurity: require("./loginSecurity"),
  config,
  view,
  fragments,
  email,
  totp,
  backup,
  backupOffsite,
  backupVerification,
  cron,
  androidAutomationBatches: require("./androidAutomationBatchManager"),
  androidAutomationTriggers: require("./androidAutomationTriggerManager"),
  realtimeCluster,
  realtime,
  notification,
  notificationPreferences,
  telegram,
  tmproxy,
  logger,
  audit,
  maintenancePolicy,
  siteSettings,
  customCode,
  analytics,
  cleanup,
  emailTemplates,
  systemAlerts,
  systemHealth,
  sloCapacity,
  cspReports,
  disasterRecovery,
  releaseSmoke,
  systemTasks,
  tasks,
  systemUpdates,
  loadBalancer: require("./loadBalancer"),
  vpsFleet: require("./vpsFleet"),
  userActivity,
  globalSearch,
  accountControl,
  permissionEngine,
  eventBus,
  jobQueue,
  studioSchedules: require("./studioSchedules"),
  languageTranslation: require("./languageTranslation"),
  webhooks: require("./webhooks"),
  apiManagement: require("./apiManagement"),
  trash: require("./trash"),
  dataTransfer: require("./dataTransfer"),
  credentials: require("./credentials"),
  migrations,
  featureFlags,
  incidents,
  securityDefense,
  cloudflareDefense,
  storage,
  storageManagement,
  retention,
  moduleRegistry,
  repairTools,
  moduleAutoRecovery,
  databaseHealth: require("./databaseHealth"),
  databaseExplorer: require("./databaseExplorer"),
  databaseDocuments: require("./databaseDocuments"),
  databaseJobs: require("./databaseJobs"),
  databaseBatches: require("./databaseBatches"),
  databaseStreams: require("./databaseStreams"),
  databaseWorkbench: require("./databaseWorkbench"),
  databaseQueryLibrary: require("./databaseQueryLibrary"),
  databaseProfile: require("./databaseProfile"),
  databaseIndexSampling: require("./databaseIndexSampling"),
  databaseGovernance: require("./databaseGovernance"),
  databaseAdvisor: require("./databaseAdvisor"),
  databaseTrends: require("./databaseTrends"),
  databaseIndexLab: require("./databaseIndexLab"),
  addons
};
