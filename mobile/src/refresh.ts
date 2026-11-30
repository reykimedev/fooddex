import { REFRESH_PATIENCE_MS, within } from '@fooddex/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { engine, onWeb } from './api';

/**
 * Pull down and Retry: sync the phone's copy and reload what the screen shows, but stop the spinner
 * after a few seconds. A server that is off can leave a request open for minutes; then the bar says
 * offline (phone) and the screen keeps what it has. The requests carry on and still count when they end.
 * Other loading (opening a screen, the sync every 30 seconds, saving) waits as before.
 *
 * `reload` defaults to reloading every query on screen.
 */
export function useManualRefresh(reload?: () => Promise<unknown>) {
  const qc = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    setRefreshing(true);
    const again = reload ? reload() : qc.invalidateQueries();
    void Promise.all([
      onWeb ? null : engine.syncWithin(REFRESH_PATIENCE_MS),
      within(again, REFRESH_PATIENCE_MS),
    ]).finally(() => setRefreshing(false));
  };
  return { refreshing, refresh };
}
