// identity context — public surface.
export { IdentityServiceImpl, UNNAMED_MEMBER } from './service.js';
export { NotificationSettingsServiceImpl } from './notification-settings.js';
export { DevicesServiceImpl } from './devices.js';
export { identityQueryAccess } from './queries.js';
export type {
  CommunityNotificationSettingsScope,
  IdentityQueries,
  NotificationSettingsScope,
} from './queries.js';
export { notificationSettingsCategories } from './notification-settings-view.js';
export type {
  NotificationSettingsCatalog,
  NotificationSettingsInput,
} from './notification-settings-view.js';
export { identityEvents } from './events.js';
export type {
  IdentityService,
  IdentityRepository,
  UserProvisioner,
  UserResolver,
  UserEditor,
  SessionAdmin,
  AuthHeaders,
  MemberActor,
  SettingChange,
  SettingKey,
  NotificationSettingsService,
  NotificationCategoryReader,
  CommunityAccessReader,
  OrgUserReader,
  DeviceRegistration,
  DevicesService,
  NewDevice,
  UserDetails,
  UserIdsQuery,
  UserSort,
} from './ports.js';
export type { User, UserProfile } from './model.js';
export type { ProfilePatch, UpdateProfileInput } from './ports.js';
export type { UserId, CreateUserInput, ProvisionUserInput, UpdateUserInput } from './types.js';
export type { IdentityEvent, UserCreated, UserDeleted, UserUpdated } from './events.js';
export * from './access.js';
