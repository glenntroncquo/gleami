/**
 * Scrolls so `ratio` (0–1 of the grid's height) sits in the middle of the
 * visible area below the sticky header. Uses rects rather than offsetTop, which
 * depends on which ancestor happens to be positioned.
 */
export function centerTimeInScroller(
  scroller: HTMLElement,
  grid: HTMLElement,
  ratio: number,
  stickyHeaderHeight = 0,
) {
  const gridRect = grid.getBoundingClientRect();
  const gridTop =
    gridRect.top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  scroller.scrollTop =
    gridTop +
    ratio * gridRect.height -
    (scroller.clientHeight + stickyHeaderHeight) / 2;
}
