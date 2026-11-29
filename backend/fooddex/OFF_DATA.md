# Open Food Facts data in Fooddex

`off_ch.db` holds the products [Open Food Facts](https://world.openfoodfacts.org) lists as sold in
Switzerland, cut to the fields Fooddex uses (name, brand, package size, categories, labels, allergens,
nutrition, Nutri-Score, NOVA, Eco-Score, ingredients, storage, addresses of the product photos).
`scripts/off_builtin.py` builds it from the Open Food Facts dump; the date of the export is in its
`meta` table.

The data is © Open Food Facts contributors and is made available under the
[Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL). Individual contents
are under the [Database Contents License 1.0](https://opendatacommons.org/licenses/dbcl/1-0/); product
photos (not shipped, loaded from images.openfoodfacts.org) are under
[CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).

`off_ch.db` is a derived database under the ODbL: it stays under the ODbL, and anyone who gets Fooddex
gets it with this notice. Corrections belong on Open Food Facts itself, so everyone gets them.
