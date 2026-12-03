/** The web app shows the reminders page but sends no notifications (#47). */
export const notificationsSupported = false;

export type NotifyPermission = 'on' | 'off' | 'blocked';

export const notifyPermission = async (): Promise<NotifyPermission> => 'off';
export const turnOnNotifications = async (): Promise<NotifyPermission> => 'off';
export const startBackgroundCheck = async (): Promise<void> => undefined;
export const openNotificationSettings = (): void => undefined;
export const sendTestNotification = async (): Promise<void> => undefined;
export const checkReminders = async (): Promise<number> => 0;
export const useReminderNotifications: (on: boolean, open: () => void) => void = () => undefined;
