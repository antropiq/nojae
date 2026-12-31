// The tab's refresh, as the one seam the restart flow reaches for navigation:
// jsdom locks the window's own `location.reload`, so a test spies on this object
// instead of the window.

export const pageReload = {
  /** Refresh the tab onto the process that just replaced the server. */
  reload(): void {
    window.location.reload()
  },
}
