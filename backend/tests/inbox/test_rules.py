"""Notice and paper-request rules (store/notices.ts, papers.ts). Pure."""

from __future__ import annotations

import uuid

from app.modules.inbox.service import add_asker, owner_cap, paper_key


def test_second_ask_adds_the_name_once_rf16d() -> None:
    assert add_asker(None, "Asha") == "Asha"
    assert add_asker("Asha", "Bhanu") == "Asha, Bhanu"
    assert add_asker("Asha, Bhanu", "Asha") == "Asha, Bhanu"


def test_paper_key_shape() -> None:
    shop = uuid.UUID(int=1)
    assert paper_key(shop, "TR-022", None, "first") == f"{shop}#TR-022##first"
    assert paper_key(shop, "TR-031", "24R", "refresher") == f"{shop}#TR-031#24R#refresher"


def test_owner_cap() -> None:
    assert owner_cap("classroom", "first", False) == "paper.classroom"
    assert owner_cap("ojt", "refresher", False) == "paper.refresher"
    assert owner_cap("l4", "first", True) == "paper.refresher"
