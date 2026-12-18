from decimal import Decimal as D

import pytest

from spliddy_api.money import SplitError, compute_owed, distribute, entry_effect, settle


def test_distribute_sums_exactly() -> None:
    out = distribute(D("10.00"), {"a": D(1), "b": D(1), "c": D(1)})
    assert sum(out.values()) == D("10.00")
    assert sorted(out.values()) == [D("3.33"), D("3.33"), D("3.34")]


def test_distribute_negative_and_weights() -> None:
    out = distribute(D("-1.00"), {"a": D(2), "b": D(1)})
    assert out == {"a": D("-0.67"), "b": D("-0.33")}


def test_compute_modes() -> None:
    assert compute_owed(D("90"), "shares", {"a": D(2), "b": D(1)}) == {"a": D("60.00"), "b": D("30.00")}
    assert compute_owed(D("50"), "percent", {"a": D(70), "b": D(30)}) == {"a": D("35.00"), "b": D("15.00")}
    assert compute_owed(D("20"), "amounts", {"a": D("12.5"), "b": D("7.5")}) == {"a": D("12.50"), "b": D("7.50")}
    assert compute_owed(D("20"), "equal", {"a": D(1), "b": D(0)}) == {"a": D("20.00")}
    with pytest.raises(SplitError):
        compute_owed(D("20"), "percent", {"a": D(50)})
    with pytest.raises(SplitError):
        compute_owed(D("20"), "amounts", {"a": D(5)})


def test_income_flips_sign() -> None:
    eff = entry_effect("income", [("a", D(30), D(15)), ("b", D(0), D(15))], D(1))
    assert eff == {"a": D(-15), "b": D(15)}


def test_settle_minimal() -> None:
    out = settle({"a": D("50"), "b": D("-20"), "c": D("-30")})
    assert sorted((f, t, a) for f, t, a in out) == [("b", "a", D("20.00")), ("c", "a", D("30.00"))]
    out = settle({"a": D("10"), "b": D("-10"), "c": D("5"), "d": D("-5")})
    assert len(out) == 2
