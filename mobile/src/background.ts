import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import './startI18n';
import { BACKGROUND_TASK, checkReminders } from './notify';
import { lookAndTell } from './updates';

/**
 * The background check, run by Android's WorkManager about every 15 minutes (later in Doze or when the
 * battery is low), also with the app closed. It shows due reminders and, at most every 6 hours, tells
 * about a new build.
 *
 * Imported from index.ts, before the app: when Android starts Fooddex in the background nothing renders,
 * so App.tsx and what it imports never load, and a task defined there would never be found.
 *
 * R8 once stripped WorkManager's constructors in release builds and the app hung at launch
 * (expo#52173): `app.json` keeps them. The task always ends within TASK_LIMIT_MS (expo#49422: a task
 * that never ends blocks the next ones).
 */
const TASK_LIMIT_MS = 25_000;

TaskManager.defineTask(BACKGROUND_TASK, async () => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((done) => { timer = setTimeout(() => done('late'), TASK_LIMIT_MS); });
  try {
    const r = await Promise.race([Promise.allSettled([checkReminders(), lookAndTell({ inBackground: true })]), late]);
    return r === 'late' ? BackgroundTask.BackgroundTaskResult.Failed : BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  } finally {
    clearTimeout(timer);
  }
});
