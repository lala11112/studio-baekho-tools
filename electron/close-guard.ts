/**
 * Order of the app-close questions. Nothing is closed until every question was answered:
 * the running-work question comes first, and the map (which asks about its own unsaved
 * work and unloads) is closed only after the user really decided to quit.
 */
export type CloseGuardOptions = {
  isDisposed: () => boolean;
  hasActiveWork: () => boolean;
  /** Resolves true when the user chose to quit although work is running. */
  confirmQuit: () => Promise<boolean>;
  mapOpen: () => boolean;
  /** Resolves false when the user kept the map open. */
  closeMap: () => Promise<boolean>;
  closeWindow: () => void;
};
export function createCloseGuard(options: CloseGuardOptions) {
  let allowClose = false, asking = false;
  async function ask() {
    try {
      if (options.hasActiveWork() && !(await options.confirmQuit())) return;
      if (options.mapOpen() && !(await options.closeMap())) return;
      allowClose = true;
    } catch {
      return; // A failed question keeps the app and its unsaved work open.
    } finally {
      asking = false;
    }
    options.closeWindow();
  }
  return (event: { preventDefault(): void }) => {
    if (allowClose || options.isDisposed()) return;
    if (!options.hasActiveWork() && !options.mapOpen()) return;
    event.preventDefault();
    if (asking) return;
    asking = true;
    void ask();
  };
}
