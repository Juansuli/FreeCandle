"""The drawings of the charts, kept here so that every device of the user shows the same ones. The page sends only the ones that
changed, so a device that does not know about a drawing of another one cannot erase it."""
import json
import uuid
from threading import Lock

import alpaca
import private_files
from problems import Refused, problem

FILE = alpaca.KEYS_FILE.with_name("drawings.json")
MOST = 2000
LONGEST = 4000  # characters of one drawing. The longest ones, Fibonacci, take about 1,400

lock = Lock()


def state():
    """id says which file this is. When it changes, the file was lost, and the page sends its copy again.
    applied is the last batch of changes of each browser."""
    return private_files.read(FILE, {"id": None, "drawings": {}, "applied": {}})


def is_number(value):
    return type(value) in (int, float)


def check(drawing_id, drawing):
    """What the chart needs to show it. One that it cannot read would be lost there without a word."""
    try:
        points = drawing["points"]
        fits = len(json.dumps(drawing, allow_nan=False)) <= LONGEST
        good = (fits and drawing["id"] == drawing_id and type(drawing["kind"]) is str and type(points) is list and points
                and all(is_number(point["time"]) and is_number(point["price"]) for point in points))
    except (KeyError, TypeError, ValueError):
        good = False
    if not good:
        raise Refused(problem("badDrawing"))


def save(browser, batch, changes):
    """changes is {symbol: {id: the drawing, or None if it was deleted}}. All of them are saved, or none.
    A browser that did not get the answer sends the same batch again, maybe days later, when another device changed those drawings."""
    if not all(type(each) is str and 0 < len(each) <= 40 for each in (browser, batch)):
        raise Refused(problem("invalidRequest"))
    with lock:
        saved = state()
        if saved["applied"].get(browser) == batch:
            return
        drawings = saved["drawings"]
        for symbol, changed in changes.items():
            kept = {drawing["id"]: drawing for drawing in drawings.pop(symbol, [])}
            for drawing_id, drawing in changed.items():
                if drawing is None:
                    kept.pop(drawing_id, None)
                else:
                    check(drawing_id, drawing)
                    kept[drawing_id] = drawing
            if kept:
                drawings[symbol] = list(kept.values())
        if sum(map(len, drawings.values())) > MOST:
            raise Refused(problem("tooManyDrawings", MOST))
        private_files.write(FILE, {"id": saved["id"] or uuid.uuid4().hex, "drawings": drawings,
                                   "applied": {**saved["applied"], browser: batch}})
