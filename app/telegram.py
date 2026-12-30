"""Optional messages by Telegram, through a bot that the user creates.

The bot's key is a secret. It stays in its file and in the requests to Telegram, which carry it in the URL. So no exception
of those requests leaves call(): what comes out is a Refused that only says what happened.
"""
import json
import re
import secrets
from threading import Lock
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import alpaca
import private_files
from problems import Refused, problem

API = "https://api.telegram.org"
FILE = alpaca.KEYS_FILE.with_name("telegram.json")  # { key, bot, code, chat: { id, name }, enabled, failure }

lock = Lock()
candidate = {}  # the chat found last, until the user says that it is theirs


def call(key, method, **params):
    if not key:
        raise Refused(problem("telegramWrongKey"))
    request = Request(f"{API}/bot{key}/{method}", json.dumps(params).encode(), {"Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=10) as response:
            return json.load(response)["result"]
    except HTTPError as error:
        code = error.code
    except (*alpaca.NO_ANSWER, ValueError):
        code = None
    # Raised out here, so that the original exception does not travel with this one.
    reasons = {None: problem("telegramDown"), 400: problem("telegramNoChat"), 401: problem("telegramWrongKey"),
               403: problem("telegramBlocked"), 404: problem("telegramWrongKey")}
    raise Refused(reasons.get(code, problem("telegramError", code)))


def settings():
    return private_files.read(FILE, {})


def update(key, **changes):
    """Changes the settings, unless the key was replaced or removed in the meantime."""
    with lock:
        current = settings()
        if current.get("key") == key:
            private_files.write(FILE, {**current, **changes})


def state():
    """What the page can know: everything but the key and the number of the chat."""
    found = settings()
    chat = found.get("chat")
    return {"hasKey": "key" in found, "bot": found.get("bot"), "code": found.get("code"), "chat": chat and chat["name"],
            "enabled": found.get("enabled", False), "failure": found.get("failure")}


def active():
    found = settings()
    return bool(found.get("chat") and found["enabled"])


def save_key(key):
    key = key.strip()
    if not re.fullmatch(r"[0-9]+:[A-Za-z0-9_-]+", key):
        raise Refused(problem("telegramWrongKey"))
    bot = call(key, "getMe")["username"]
    with lock:
        private_files.write(FILE, {"key": key, "bot": bot, "code": secrets.token_hex(4), "chat": None, "enabled": False, "failure": None})


def remove_key():
    with lock:
        FILE.unlink(missing_ok=True)


def find_chat():
    """The person who sent the code to the bot. Anybody can find the bot and copy the user's name, but only the user sees the code."""
    expected = f"/start {settings().get('code')}"
    messages = [each["message"] for each in call(settings().get("key"), "getUpdates") if "message" in each]
    chats = [message["chat"] for message in messages
             if message["chat"]["type"] == "private" and message.get("text", "").strip().lower() == expected]
    if not chats:
        raise Refused(problem("telegramNobody"))
    chat = chats[-1]
    name = " ".join(part for part in (chat.get("first_name"), chat.get("last_name")) if part)
    candidate.clear()
    candidate.update(id=chat["id"], name=f"{name} (@{chat['username']})" if chat.get("username") else name)
    return dict(candidate)


def confirm_chat(chat_id):
    """The user recognised the chat. Only the one that was shown is accepted."""
    if candidate.get("id") != chat_id:
        raise Refused(problem("telegramNobody"))
    update(settings().get("key"), chat=dict(candidate), enabled=True, failure=None)


def enable(enabled):
    update(settings().get("key"), enabled=enabled)


def send(text):
    """Remembers how it went, for the menu to show the last failure."""
    found = settings()
    if not found.get("chat"):
        raise Refused(problem("telegramNobody"))
    try:
        call(found["key"], "sendMessage", chat_id=found["chat"]["id"], text=text)
    except Refused as refusal:
        update(found["key"], failure=refusal.answer)
        raise
    update(found["key"], failure=None)
