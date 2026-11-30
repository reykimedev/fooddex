"""Similar products in the history check: a new mustard shows the mustards already rated."""

from fooddex.models import Product
from fooddex.similar import THRESHOLD, score, similar


def _p(pid, name, **kw):
    return Product(id=pid, name=name, category=kw.pop("category", "Other"), off_categories=kw.pop("tags", []), **kw)


def test_score_counts_type_name_tags_and_ingredients():
    dijon = _p(1, "Maille Dijon mustard", brand="Maille", type_id=7)
    thomy = _p(2, "Thomy Mustard mild", brand="Thomy", type_id=7)
    mayo = _p(3, "Thomy Mayonnaise", brand="Thomy")
    assert score(dijon, thomy) >= THRESHOLD + 3  # same type and "mustard"
    assert score(thomy, mayo) < THRESHOLD  # the brand alone is no likeness
    tagged = _p(4, "Senf scharf", tags=["en:condiments", "en:mustards"])
    other = _p(5, "Moutarde", tags=["en:condiments", "en:mustards"])
    assert score(tagged, other) >= THRESHOLD
    a = _p(6, "Crackers", off_data={"ingredients_text": "wheat flour, salt, rosemary"})
    b = _p(7, "Grissini", off_data={"ingredients_text_de": "Wheat flour, Salt, Rosemary"})
    assert score(a, b) == 2


def test_similar_never_lists_itself_and_sorts_best_first():
    new = _p(1, "Coop Mustard medium", brand="Coop", type_id=7)
    close = _p(2, "Thomy Mustard mild", brand="Thomy", type_id=7)
    loose = _p(3, "Mustard seeds")
    far = _p(4, "Ketchup")
    assert similar(new, [far, loose, new, close]) == [close, loose]


def test_similar_endpoint_shows_ratings_and_never_buy(client):
    def make(name):
        return client.post("/api/products", json={"name": name}).get_json()

    new, rated, banned, unrelated = (
        make("Coop Senf mild"),
        make("Thomy Senf"),
        make("Migros Senf scharf"),
        make("Rivella"),
    )
    client.put(f"/api/history/product/{rated['id']}/rating", json={"stars": 4})
    client.put(f"/api/history/product/{banned['id']}/never-buy", json={"never_buy": True})
    client.post(f"/api/history/product/{unrelated['id']}")
    got = client.get(f"/api/history/product/{new['id']}/similar").get_json()
    by_id = {h["product"]["id"]: h for h in got}
    assert set(by_id) == {rated["id"], banned["id"]}  # products never had are left out, and so is Rivella
    assert by_id[rated["id"]]["average_stars"] == 4 and by_id[banned["id"]]["never_buy"]
    assert client.get("/api/history/product/999/similar").status_code == 404
