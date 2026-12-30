"""What goes wrong, in a form for the user. The browser has the texts, in texts.js, in the language of the user."""
from urllib.error import HTTPError

import alpaca


def problem(key, *values):
    return {"error": key, "values": values}


class Refused(Exception):
    """Something the user asked for that cannot be done. answer is the problem to show."""

    def __init__(self, answer):
        super().__init__(answer["error"])
        self.answer = answer


ALPACA_ERRORS = (alpaca.MissingKeys, HTTPError, *alpaca.NO_ANSWER)


def alpaca_problem(error):
    if isinstance(error, alpaca.MissingKeys):
        return problem("missingKeys", str(alpaca.KEYS_FILE))
    if isinstance(error, HTTPError):
        reasons = {401: problem("keysRejected"), 429: problem("requestLimit")}
        return reasons.get(error.code, problem("alpacaError", error.code))
    return problem("alpacaDown")
