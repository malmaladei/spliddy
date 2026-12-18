"""Feste Kategorien mit Emoji und eine einfache Zuordnung über Stichwörter im Titel."""

import re

CATEGORIES: dict[str, dict[str, str]] = {
    "groceries": {"name": "Lebensmittel", "emoji": "🛒"},
    "restaurant": {"name": "Essen & Trinken", "emoji": "🍽️"},
    "transport": {"name": "Mobilität", "emoji": "🚗"},
    "housing": {"name": "Wohnen", "emoji": "🏠"},
    "utilities": {"name": "Nebenkosten", "emoji": "💡"},
    "household": {"name": "Haushalt", "emoji": "🧴"},
    "shopping": {"name": "Shopping", "emoji": "🛍️"},
    "entertainment": {"name": "Freizeit", "emoji": "🎬"},
    "travel": {"name": "Reisen", "emoji": "✈️"},
    "health": {"name": "Gesundheit", "emoji": "💊"},
    "gifts": {"name": "Geschenke", "emoji": "🎁"},
    "subscriptions": {"name": "Abos", "emoji": "🔁"},
    "pets": {"name": "Tiere", "emoji": "🐾"},
    "transfer": {"name": "Überweisung", "emoji": "💸"},
    "other": {"name": "Sonstiges", "emoji": "📦"},
}

_KEYWORDS: dict[str, list[str]] = {
    "groceries": [
        "rewe", "edeka", "aldi", "lidl", "netto", "penny", "kaufland", "norma", "markt", "einkauf", "supermarkt",
        "bäcker", "baecker", "metzger", "metzgerei", "spar", "migros", "coop", "lebensmittel", "obst", "gemüse",
        "tegut", "alnatura", "denns", "bio", "wochenmarkt", "getränke", "getraenke", "brot", "kuchen",
    ],
    "restaurant": [
        "restaurant", "essen", "pizza", "döner", "doener", "sushi", "burger", "café", "cafe", "kaffee", "bar",
        "abendessen", "mittagessen", "frühstück", "fruehstueck", "brunch", "lieferando", "imbiss", "eis", "bier",
        "wein", "punsch", "glühwein", "biergarten", "kneipe", "pommes", "fondue", "dinner", "lunch",
    ],
    "transport": [
        "tanken", "benzin", "diesel", "maut", "parken", "parkhaus", "zug", "bahn", "db ", "ticket", "taxi", "uber",
        "bus", "flug", "fähre", "faehre", "vignette", "tüv", "tuev", "dekra", "werkstatt", "motoröl", "auto",
        "carsharing", "miles", "share now", "fahrrad", "fietsen",
    ],
    "housing": ["miete", "kaution", "hausverwaltung", "makler", "möbel", "moebel", "ikea", "airbnb", "wohnung"],
    "utilities": ["strom", "gas", "wasser", "internet", "telekom", "vodafone", "o2", "gez", "rundfunk", "heizung"],
    "household": ["dm", "rossmann", "drogerie", "müller", "putzen", "reinigung", "waschmittel", "haushalt", "baumarkt", "obi", "hornbach"],
    "shopping": ["amazon", "zalando", "kaufhof", "kleidung", "h&m", "zara", "schuhe", "media markt", "saturn"],
    "entertainment": [
        "kino", "konzert", "theater", "museum", "metropolis", "segeln", "ski", "schwimmbad", "therme", "bowling",
        "festival", "eintritt", "verein", "sport", "fitness", "spiel",
    ],
    "travel": ["hotel", "urlaub", "reise", "booking", "unterkunft", "ferienwohnung", "camping", "hostel"],
    "health": ["apotheke", "arzt", "orthomol", "medikament", "zahnarzt", "physio", "brille", "kontaktlinsen"],
    "gifts": ["geschenk", "weihnachtsgeschenk", "geburtstag", "hochzeit", "blumen"],
    "subscriptions": ["netflix", "spotify", "disney", "abo", "prime", "icloud", "youtube", "zeitung"],
    "pets": ["tierarzt", "futter", "katze", "hund"],
}

_PATTERNS = {
    cat: re.compile(r"(?<![a-zäöüß])(" + "|".join(re.escape(w.strip()) for w in words) + r")", re.I)
    for cat, words in _KEYWORDS.items()
}


def guess_category(title: str) -> str:
    t = title.lower()
    for cat, pattern in _PATTERNS.items():
        if pattern.search(t):
            return cat
    return "other"


def emoji_for(category: str) -> str:
    return CATEGORIES.get(category, CATEGORIES["other"])["emoji"]
