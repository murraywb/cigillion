# Cigillion

A daily trivia game where every question is about cigarettes: brands, slang, films, books, music, sport, science and smoking around the world.

The rarer your correct answer, the further your cigarette burns. Smoke all 60mm to reach the filter.

| Bracket | How rare | Burn |
|---|---|---|
| Didn't inhale | 15%+ of players said it | +2mm |
| Decent toke | 5–15% | +5mm |
| Fat cloud | 1.5–5% | +8mm |
| Smoke rings | under 1.5% | +12mm |

There's one pack a day, the same for everyone: 7 questions with 25 seconds each. Wrong guesses cost only time. You get one go per pack, and a reload doesn't reset the clock. Answers are kept hidden until you finish the pack, then all of them are shown.

## How daily packs are chosen

Pack #1 was 21 Dec 2026 (set by `LAUNCH` in `js/game.js`). The bank is dealt into packs of 7, spreading the categories so a pack rarely repeats one. With 47 questions you get 6 days of fresh packs before the deck is reshuffled. Adding or removing questions changes how packs are dealt, so ship bank changes just after midnight to keep a given day's pack the same for everyone.

## Running it

It's a static site with no build step or dependencies. Either open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
```

Then visit http://localhost:8000.

## Project layout

- `index.html`: page structure: start screen, question/result/end views and the answer review
- `css/style.css`: the retro pixel theme (red and white), the cigarette, smoke and ash animations
- `js/game.js`: game loop, answer matching, daily pack dealing, scoring, sharing, resume and stats (saved in localStorage), pixel-art drawing
- `js/questions.js`: the question bank

## Adding questions

Add an entry to `js/questions.js`:

```js
{
  id: "unique-slug",
  cat: "Brands",                      // category chip shown above the question
  prompt: "Name a cigarette brand.",
  answers: [
    ["Marlboro", 30, ["marlborough"]],    // [name, est. % of players, aliases]
    ["Pall Mall", 4],
    ["Smoke on the Water", 20, [], [["smoke", "water"]]]  // optional keyword sets
  ]
}
```

The percentage decides the bracket.

**The "johnny" backdoor:** typing `johnny` is accepted on every question and scores as Smoke rings. It's set by `JOHNNY` in `js/game.js`. Matching ignores case, punctuation, accents, a leading "the", plurals and small typos.

## Known limitations

- The rarity percentages are hand-estimated, not measured from real players. A small backend that logs answers would let them be computed from real data.
- Facts were written from general knowledge and should be spot-checked before a public launch, especially the "Around the World" figures, which change over time.
- The answer lists (about 2,250 answers across 47 questions) were widened by research passes. Most entries came from general knowledge, with only some checked against web sources. Obscure entries in the brand, cast-list and chemical questions are the likeliest to contain mistakes.
