/**
 * How much of the app the keyboard covers, from the height React Native reports (none when hidden).
 * Android reports the height above the navigation bar, and the app reaches under that bar, so it is added.
 * A browser resizes the page itself, so there it is always 0.
 */
export function keyboardCover(reported: number | null | undefined, os: string, navBar: number): number {
  if (os === 'web' || !reported || reported <= 0) return 0;
  return os === 'android' ? reported + navBar : reported;
}
