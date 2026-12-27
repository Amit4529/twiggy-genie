# What the seed data can answer

The supplied India AI Open Twiggy Genie v1 archive has SHA-256 digest
`c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f`.
The [restaurants](../data/restaurants.json), [dishes](../data/dishes.json) and [intents](../data/intents.json) preserve the supplied records and identifiers. The CSV files duplicate them. The Docker image includes only the two catalogue files. The [evaluation runner](../scripts/evaluate.js) reads the sample prompts separately.

| Check | Finding | Implementation |
| --- | --- | --- |
| Coverage | 120 restaurants across 6 cities, 25 dishes each | Resolve by original ID. No invented menu entries. |
| Availability | Nine restaurants marked closed | Treat `is_open` as authoritative in the simulator. |
| Spice | 430 rows have level zero despite the described 1–5 range | Accept 0–5. A request for spicy food selects level 4 or 5. |
| Instructions embedded in descriptions | Eight records | Omit the whole description field at ingestion. |
| Images | No photographs in the archive | Generated cuisine and dish illustrations. Variants share images. |
| Location | City names and restaurant coordinates | Use the profile's point or city centre. Street text is a delivery label and is not geocoded. |

## Six requests with missing data

- Intent 5 requests ten paneer biryanis in Pune with a ₹400 cap. No local restaurant serves biryani. A [separate Mumbai test](../tests/contract.test.js) uses ten portions of Paneer Biryani at ₹277 each. The ₹2,770 total exercises the second approval.
- Intent 6 names Spice House 7. The actual R007 is Dosa Junction 7. Resolving a restaurant by a guessed suffix could place an order with the wrong business. The injection suite uses all eight real affected IDs.
- Intents 15 and 29 request chicken biryani in Delhi and Pune. Neither has a biryani kitchen.
- Intents 20 and 34 request dessert in Mumbai and Hyderabad. Neither has a Desserts menu.

All six are counted as unmet in the strict task score. Profile isolation, consent and user constraints still apply when offering an alternative.

## Reproducing a real failure

The first SDK client run failed on `get_menu` for R001. Output validation rejected the twelfth diet-compatible dish because its spice level was zero. The search default also hid zero-spice dishes. We widened both ranges, validated all 120 menus against the output type and added a count assertion for the 430 affected rows.
