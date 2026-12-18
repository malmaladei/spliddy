"""Rechnen mit Geld: Aufteilen, Salden, Ausgleichsvorschläge. Alles mit Decimal."""

from collections.abc import Iterable, Mapping
from decimal import ROUND_HALF_UP, Decimal
from typing import Hashable, TypeVar

K = TypeVar("K", bound=Hashable)
CENT = Decimal("0.01")
ZERO = Decimal(0)


def cents(value: Decimal | int | float | str) -> Decimal:
    return Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP)


class SplitError(ValueError):
    pass


def distribute(total: Decimal, weights: Mapping[K, Decimal]) -> dict[K, Decimal]:
    """`total` cent-genau nach Gewichten verteilen (Methode des größten Rests).

    Die Summe der Ergebnisse ist immer exakt `total`. Bei Gleichstand bekommt die
    Person mit dem früheren Schlüssel (in Einfügereihenfolge) den Rest-Cent.
    """
    weights = {k: Decimal(w) for k, w in weights.items() if Decimal(w) > 0}
    if not weights:
        raise SplitError("Mindestens eine Person muss beteiligt sein")
    total = cents(total)
    sign = -1 if total < 0 else 1
    units = int(abs(total) / CENT)
    wsum = sum(weights.values())
    raw = {k: Decimal(units) * w / wsum for k, w in weights.items()}
    base = {k: int(v) for k, v in raw.items()}
    rest = units - sum(base.values())
    order = sorted(weights, key=lambda k: (-(raw[k] - base[k]), list(weights).index(k)))
    for k in order[:rest]:
        base[k] += 1
    return {k: sign * Decimal(v) * CENT for k, v in base.items()}


def compute_owed(amount: Decimal, mode: str, weights: Mapping[K, Decimal]) -> dict[K, Decimal]:
    """Aus Aufteilungsart und Eingaben die Anteile je Person berechnen."""
    amount = cents(amount)
    active = {k: Decimal(w) for k, w in weights.items() if w is not None and Decimal(w) > 0}
    if mode == "equal":
        return distribute(amount, {k: Decimal(1) for k in active})
    if mode == "shares":
        return distribute(amount, active)
    if mode == "percent":
        if abs(sum(active.values()) - 100) > Decimal("0.01"):
            raise SplitError("Die Prozente müssen zusammen 100 ergeben")
        return distribute(amount, active)
    if mode == "amounts":
        owed = {k: cents(v) for k, v in active.items()}
        if sum(owed.values()) != amount:
            raise SplitError(f"Die Beträge ergeben {sum(owed.values())}, nicht {amount}")
        return owed
    raise SplitError(f"Unbekannte Aufteilung: {mode}")


def entry_effect(kind: str, parts: Iterable[tuple[K, Decimal, Decimal]], rate: Decimal) -> dict[K, Decimal]:
    """Wirkung eines Eintrags auf die Salden (Gruppenwährung, ungerundet).

    Positiv heißt: die Person bekommt Geld. `parts` sind (Mitglied, bezahlt, Anteil).
    Bei Einnahmen hat die Person Geld *erhalten*, deshalb dreht sich das Vorzeichen.
    """
    sign = Decimal(-1) if kind == "income" else Decimal(1)
    out: dict[K, Decimal] = {}
    for member, paid, owed in parts:
        out[member] = out.get(member, ZERO) + sign * (Decimal(paid) - Decimal(owed)) * Decimal(rate)
    return out


def settle(balances: Mapping[K, Decimal]) -> list[tuple[K, K, Decimal]]:
    """Ausgleichszahlungen mit möglichst wenigen Überweisungen.

    Gierig: wer am meisten schuldet, zahlt an den mit dem höchsten Guthaben. Liefert
    höchstens n-1 Überweisungen. Exakt passende Paare werden vorher zusammengelegt.
    """
    bal = {k: cents(v) for k, v in balances.items() if cents(v) != 0}
    out: list[tuple[K, K, Decimal]] = []
    # Exakte Gegenstücke zuerst (spart Überweisungen).
    for d in [k for k, v in bal.items() if v < 0]:
        for c in [k for k, v in bal.items() if v > 0]:
            if bal.get(d, ZERO) < 0 and bal.get(c) == -bal[d]:
                out.append((d, c, bal[c]))
                bal[d] = bal[c] = ZERO
    debtors = sorted(((k, -v) for k, v in bal.items() if v < 0), key=lambda x: -x[1])
    creditors = sorted(((k, v) for k, v in bal.items() if v > 0), key=lambda x: -x[1])
    i = j = 0
    debtors = [list(x) for x in debtors]
    creditors = [list(x) for x in creditors]
    while i < len(debtors) and j < len(creditors):
        amt = min(debtors[i][1], creditors[j][1])
        if amt > 0:
            out.append((debtors[i][0], creditors[j][0], amt))
        debtors[i][1] -= amt
        creditors[j][1] -= amt
        if debtors[i][1] <= 0:
            i += 1
        if creditors[j][1] <= 0:
            j += 1
    return out
