// The approval action a reschedule runs through (Sales slice 8 plan §4). Its own file so the
// ending's blockers can name it without importing the reschedule's services.
export const RESCHEDULE_ACTION = 'sales.schedule.reschedule' as const
