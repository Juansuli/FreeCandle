"""JSON files of the user. They live next to alpaca.env, outside the folder that is served over HTTP."""
import json
import os

from problems import Refused, problem


def read(path, default):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text())
    except ValueError:  # touched by hand; writing over it would lose what it had
        raise Refused(problem("brokenFile", str(path))) from None


def write(path, data):
    """Replaces the file in one step, so a crash leaves the old one or the new one. Only the user can read it."""
    draft = path.with_name(path.name + ".tmp")
    try:
        draft.unlink(missing_ok=True)  # one left by a crash could have other permissions
        with os.fdopen(os.open(draft, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as file:
            json.dump(data, file)
            file.flush()
            os.fsync(file.fileno())
        os.replace(draft, path)
    except OSError:
        raise Refused(problem("notSaved", str(path))) from None
