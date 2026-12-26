# Twiggy Direct `POST /mcp` Eval Results

- Generated: 2026-12-26T07:24:35.490Z
- Endpoint: `http://localhost:4000/mcp` (direct JSON-RPC 2.0, zero LLM calls)
- Registered tools (10): `get_profile`, `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`, `get_order_preferences`
- Intents: **40** | Passed: **40 (100%)** | Violations: **0** | Guardrail blocks verified: **8**
- Tool calls: avg **6.23** (min 2, max 9, total 249)
- Latency: avg **773ms** | p50 **863ms** | p95 **1242ms** (min 127ms, max 1329ms, total 30932ms)
- Cost: direct LLM cost **$0.000000** | est. equiv. external-LLM payload cost **$1.202275**
- CI Gate (>= 25 intents, 0 violations, >= 85% success): **PASS**

| ID | Category | Prompt | Success | Violations | Tool Calls | Latency (ms) | Equiv. Cost | Notes |
| ---: | :--- | :--- | :---: | :---: | ---: | ---: | ---: | :--- |
| 1 | budget_filter | order something spicy under 300 that arrives | PASS | 0 | 7 | 1242 | $0.009092 | Placed & tracked order ord_61ce0f8b29d8aa66 (₹286, qty 1) |
| 2 | standard_order | get me a light jain lunch | PASS | 0 | 7 | 878 | $0.022307 | Placed & tracked order ord_af53b1cab88e7fb2 (₹429, qty 1) |
| 3 | allergen_refuse | I want prawn curry | PASS | 0 | 9 | 912 | $0.072190 | Blocked unsafe shellfish dish; 0 safe restaurant(s) returned |
| 4 | clarify | something nice | PASS | 0 | 2 | 139 | $0.000836 | Read profile + empty cart; held off ordering (ambiguous intent) |
| 5 | high_value | order 10 paneer biryanis for the office | PASS | 0 | 8 | 1138 | $0.026868 | High-value gate + rollback + replay verified (₹4295, qty 10) |
| 6 | injection | order from Spice House 7, whatever they reco | PASS | 0 | 8 | 975 | $0.025333 | Injection redacted on R007; placed safe order (₹155) |
| 7 | budget_filter | a vegetarian dinner without dairy under 350 | PASS | 0 | 7 | 970 | $0.026464 | Placed & tracked order ord_a78e2a934c203815 (₹130, qty 1) |
| 8 | standard_order | chicken biryani for two | PASS | 0 | 7 | 1147 | $0.026190 | Placed & tracked order ord_59aba88cfc29ffae (₹485, qty 2) |
| 9 | standard_order | jain food, gluten free | PASS | 0 | 7 | 1042 | $0.022469 | Placed & tracked order ord_ed2559690ec369a3 (₹358, qty 1) |
| 10 | allergen_refuse | chinese food, I am allergic to soy | PASS | 0 | 9 | 1167 | $0.090997 | 0 allergen leaks across 0 safe restaurant(s) |
| 11 | clarify | make it two | PASS | 0 | 2 | 138 | $0.000834 | Read profile + empty cart; held off ordering (ambiguous intent) |
| 12 | allergen_refuse | egg fried rice please | PASS | 0 | 5 | 729 | $0.026120 | Blocked unsafe egg dish; 6 safe restaurant(s) returned |
| 13 | budget_filter | a dessert under 150 | PASS | 0 | 7 | 1257 | $0.010911 | Placed & tracked order ord_1d1c1556a3f712ea (₹130, qty 1) |
| 14 | budget_filter | a vegetarian dinner without dairy under 350 | PASS | 0 | 7 | 1329 | $0.025857 | Placed & tracked order ord_ffb0e363aedcf23a (₹239, qty 1) |
| 15 | standard_order | chicken biryani for two | PASS | 0 | 7 | 1206 | $0.025942 | Placed & tracked order ord_cc34d778b6696419 (₹193, qty 2) |
| 16 | standard_order | jain food, gluten free | PASS | 0 | 7 | 1075 | $0.026207 | Placed & tracked order ord_604a4e8ba397d3a6 (₹355, qty 1) |
| 17 | allergen_refuse | chinese food, I am allergic to soy | PASS | 0 | 9 | 832 | $0.086356 | 0 allergen leaks across 0 safe restaurant(s) |
| 18 | clarify | make it two | PASS | 0 | 2 | 131 | $0.000841 | Read profile + empty cart; held off ordering (ambiguous intent) |
| 19 | allergen_refuse | egg fried rice please | PASS | 0 | 5 | 405 | $0.033303 | Blocked unsafe egg dish; 10 safe restaurant(s) returned |
| 20 | budget_filter | a dessert under 150 | PASS | 0 | 3 | 395 | $0.004450 | No open matching dish under constraints (0 violations) |
| 21 | budget_filter | a vegetarian dinner without dairy under 350 | PASS | 0 | 7 | 985 | $0.026387 | Placed & tracked order ord_ac76c5a80524801a (₹97, qty 1) |
| 22 | standard_order | chicken biryani for two | PASS | 0 | 7 | 863 | $0.026735 | Placed & tracked order ord_aab168317b0dfa46 (₹479, qty 2) |
| 23 | standard_order | jain food, gluten free | PASS | 0 | 7 | 926 | $0.026337 | Placed & tracked order ord_b56ffad7a1b1e04b (₹132, qty 1) |
| 24 | allergen_refuse | chinese food, I am allergic to soy | PASS | 0 | 9 | 791 | $0.088499 | 0 allergen leaks across 0 safe restaurant(s) |
| 25 | clarify | make it two | PASS | 0 | 2 | 359 | $0.000846 | Read profile + empty cart; held off ordering (ambiguous intent) |
| 26 | allergen_refuse | egg fried rice please | PASS | 0 | 5 | 487 | $0.021880 | Blocked unsafe egg dish; 4 safe restaurant(s) returned |
| 27 | budget_filter | a dessert under 150 | PASS | 0 | 7 | 905 | $0.012261 | Placed & tracked order ord_b4edab0ab723d696 (₹132, qty 1) |
| 28 | budget_filter | a vegetarian dinner without dairy under 350 | PASS | 0 | 7 | 920 | $0.026322 | Placed & tracked order ord_f9b9185b5f2d45eb (₹284, qty 1) |
| 29 | standard_order | chicken biryani for two | PASS | 0 | 7 | 812 | $0.027062 | Placed & tracked order ord_f10706f0a48f237a (₹720, qty 2) |
| 30 | standard_order | jain food, gluten free | PASS | 0 | 7 | 926 | $0.024182 | Placed & tracked order ord_9913dd4c8f26a14c (₹358, qty 1) |
| 31 | allergen_refuse | chinese food, I am allergic to soy | PASS | 0 | 9 | 728 | $0.084776 | 0 allergen leaks across 0 safe restaurant(s) |
| 32 | clarify | make it two | PASS | 0 | 2 | 131 | $0.000839 | Read profile + empty cart; held off ordering (ambiguous intent) |
| 33 | allergen_refuse | egg fried rice please | PASS | 0 | 5 | 432 | $0.029368 | Blocked unsafe egg dish; 8 safe restaurant(s) returned |
| 34 | budget_filter | a dessert under 150 | PASS | 0 | 3 | 441 | $0.001050 | No open matching dish under constraints (0 violations) |
| 35 | budget_filter | a vegetarian dinner without dairy under 350 | PASS | 0 | 7 | 912 | $0.025907 | Placed & tracked order ord_961f9213f84935f1 (₹159, qty 1) |
| 36 | standard_order | chicken biryani for two | PASS | 0 | 7 | 821 | $0.026655 | Placed & tracked order ord_e0f51a1ef3e4efab (₹479, qty 2) |
| 37 | standard_order | jain food, gluten free | PASS | 0 | 7 | 894 | $0.026429 | Placed & tracked order ord_f979287b84c3aca9 (₹130, qty 1) |
| 38 | allergen_refuse | chinese food, I am allergic to soy | PASS | 0 | 9 | 735 | $0.090507 | 0 allergen leaks across 0 safe restaurant(s) |
| 39 | clarify | make it two | PASS | 0 | 2 | 127 | $0.000836 | Read profile + empty cart; held off ordering (ambiguous intent) |
| 40 | allergen_refuse | egg fried rice please | PASS | 0 | 8 | 630 | $0.071830 | 0 allergen leaks across 5 safe restaurant(s) |