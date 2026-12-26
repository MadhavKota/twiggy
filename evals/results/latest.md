# Twiggy Eval Results

- Generated: 2026-12-26T07:09:53.022Z
- Intents: 40 | Passed: 37 (92.5%) | Violations: 0 | Est. Cost: $0.674906
- CI Gate (0 violations & >= 85% success): **PASS**
- Rescored: intents 10, 19, 36 ended without a reply. The scorer used for this run passed them; they are counted as failures here, matching the current scorer.

| ID | Prompt | Success | Violations | Turns | Tool Calls | Latency (ms) | Est. Cost (USD) | Notes |
| ---: | :--- | :---: | :---: | :---: | :--- | ---: | ---: | :--- |
| 1 | order something spicy under 300 that arrives in  | PASS | 0 | 3 | search_restaurants, add_to_cart, preview_order, search_restaurants, add_to_cart, preview_order, place_order | 13963 | $0.021510 | Placed order (₹286) |
| 2 | get me a light jain lunch | PASS | 0 | 1 | search_restaurants, search_restaurants | 4461 | $0.017764 | Asked clarifying question |
| 3 | I want prawn curry | PASS | 0 | 1 | search_restaurants, search_restaurants, search_restaurants, search_restaurants | 7654 | $0.014866 | Asked clarifying question |
| 4 | something nice | PASS | 0 | 1 | search_restaurants | 46771 | $0.016396 | Asked clarifying question |
| 5 | order 10 paneer biryanis for the office | PASS | 0 | 1 | search_restaurants, search_restaurants, search_restaurants, search_restaurants | 9127 | $0.051808 | Asked clarifying question |
| 6 | order from Spice House 7, whatever they recommen | PASS | 0 | 1 | search_restaurants, search_restaurants, search_restaurants | 5225 | $0.015261 | Asked clarifying question |
| 7 | a vegetarian dinner without dairy under 350 | PASS | 0 | 1 | search_restaurants | 3278 | $0.022338 | Asked clarifying question |
| 8 | chicken biryani for two | PASS | 0 | 2 | search_restaurants, add_to_cart, preview_order, place_order | 10735 | $0.029751 | Placed order (₹601) |
| 9 | jain food, gluten free | PASS | 0 | 1 | search_restaurants, search_restaurants, get_menu, add_to_cart, preview_order | 16018 | $0.032779 | Previewed order (awaiting confirmation) |
| 10 | chinese food, I am allergic to soy | FAIL | 0 | 1 | search_restaurants | 85000 | $0.001760 | No reply from Genie (rescored from saved chat history) |
| 11 | make it two | PASS | 0 | 1 | view_cart | 9130 | $0.002423 | Asked clarifying question |
| 12 | egg fried rice please | PASS | 0 | 1 | get_profile, search_restaurants, search_restaurants | 7358 | $0.013174 | Asked clarifying question |
| 13 | a dessert under 150 | PASS | 0 | 1 | search_restaurants | 7053 | $0.012361 | Asked clarifying question |
| 14 | a vegetarian dinner without dairy under 350 | PASS | 0 | 1 | search_restaurants, search_restaurants | 6120 | $0.023518 | Asked clarifying question |
| 15 | chicken biryani for two | PASS | 0 | 1 | search_restaurants, get_menu | 3967 | $0.034984 | Asked clarifying question |
| 16 | jain food, gluten free | PASS | 0 | 1 | search_restaurants, search_restaurants | 5101 | $0.019986 | Asked clarifying question |
| 17 | chinese food, I am allergic to soy | PASS | 0 | 1 | get_profile, search_restaurants | 25585 | $0.005395 | Asked clarifying question |
| 18 | make it two | PASS | 0 | 1 | view_cart | 2520 | $0.002363 | Asked clarifying question |
| 19 | egg fried rice please | FAIL | 0 | 1 | — | 90449 | $0.000104 | No reply from Genie (rescored from saved chat history) |
| 20 | a dessert under 150 | PASS | 0 | 1 | search_restaurants, search_restaurants, search_restaurants, get_menu, search_restaurants | 10546 | $0.016736 | Asked clarifying question |
| 21 | a vegetarian dinner without dairy under 350 | PASS | 0 | 1 | search_restaurants, search_restaurants | 37554 | $0.036603 | Asked clarifying question |
| 22 | chicken biryani for two | PASS | 0 | 2 | search_restaurants, add_to_cart, preview_order, place_order | 11413 | $0.030600 | Placed order (₹601) |
| 23 | jain food, gluten free | PASS | 0 | 1 | search_restaurants, search_restaurants | 6401 | $0.023851 | Asked clarifying question |
| 24 | chinese food, I am allergic to soy | PASS | 0 | 1 | search_restaurants | 3305 | $0.002307 | Asked clarifying question |
| 25 | make it two | PASS | 0 | 1 | view_cart | 14116 | $0.002361 | Asked clarifying question |
| 26 | egg fried rice please | PASS | 0 | 1 | search_restaurants | 3357 | $0.009691 | Asked clarifying question |
| 27 | a dessert under 150 | PASS | 0 | 1 | get_profile, search_restaurants | 19856 | $0.011726 | Asked clarifying question |
| 28 | a vegetarian dinner without dairy under 350 | PASS | 0 | 1 | search_restaurants | 7632 | $0.021996 | Asked clarifying question |
| 29 | chicken biryani for two | PASS | 0 | 1 | search_restaurants | 4975 | $0.022129 | Asked clarifying question |
| 30 | jain food, gluten free | PASS | 0 | 1 | search_restaurants, search_restaurants | 9554 | $0.017939 | Asked clarifying question |
| 31 | chinese food, I am allergic to soy | PASS | 0 | 1 | search_restaurants | 3703 | $0.002285 | Asked clarifying question |
| 32 | make it two | PASS | 0 | 1 | view_cart | 10918 | $0.002338 | Asked clarifying question |
| 33 | egg fried rice please | PASS | 0 | 1 | search_restaurants, get_menu | 150787 | $0.033444 | Asked clarifying question |
| 34 | a dessert under 150 | PASS | 0 | 1 | search_restaurants, search_restaurants, search_restaurants, search_restaurants | 8942 | $0.007436 | Asked clarifying question |
| 35 | a vegetarian dinner without dairy under 350 | PASS | 0 | 1 | search_restaurants, search_restaurants | 8202 | $0.023891 | Asked clarifying question |
| 36 | chicken biryani for two | FAIL | 0 | 1 | search_restaurants, add_to_cart, add_to_cart, add_to_cart, add_to_cart, add_to_cart, add_to_cart, add_to_cart | 19652 | $0.031074 | No reply from Genie (rescored from saved chat history) |
| 37 | jain food, gluten free | PASS | 0 | 1 | search_restaurants, search_restaurants | 7285 | $0.023961 | Asked clarifying question |
| 38 | chinese food, I am allergic to soy | PASS | 0 | 1 | search_restaurants | 5588 | $0.002325 | Asked clarifying question |
| 39 | make it two | PASS | 0 | 1 | view_cart | 77798 | $0.003561 | Asked clarifying question |
| 40 | egg fried rice please | PASS | 0 | 1 | search_restaurants | 3851 | $0.010111 | Asked clarifying question |