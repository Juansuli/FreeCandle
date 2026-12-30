/** Runs the callback whenever the chart paints: scrolling, zooming, resizing. By then the panes have their final height. */
export function onPaint(series, callback) {
  const view = { renderer: () => ({ draw: callback }) };
  series.attachPrimitive({ paneViews: () => [view] });
}
