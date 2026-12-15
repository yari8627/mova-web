// Absence is not explicit activity opt-in. Never merge defaults over a saved row.
export const notificationDefaults = { invites: true, itineraryChanges: true, bookingUpdates: true, expenseUpdates: true, documentUpdates: true, tripReminders: true, activityReminders: false, reminderDaysBefore: 7, activityHoursBefore: 24 };
export const notificationBooleanKeys = ["invites", "itineraryChanges", "bookingUpdates", "expenseUpdates", "documentUpdates", "tripReminders", "activityReminders"] as const;
