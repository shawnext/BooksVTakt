// Match the suffix of a changing Vosk hypothesis against the original text.
// Keep offsets in the original UTF-16 string for the browser's Range API.
const YbrWords = (() => {
  function tokens(text) {
    return Array.from(text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}\u00ad]*/gu), match => ({
      key: match[0].toLowerCase().replace(/ё/g, "е").replace(/[\p{M}\u00ad]/gu, ""),
      start: match.index,
      end: match.index + match[0].length
    }));
  }

  class Matcher {
    constructor(words) {
      this.words = words;
      this.positions = new Map();
      words.forEach(({ key }, i) => {
        if (!this.positions.has(key)) this.positions.set(key, []);
        this.positions.get(key).push(i);
      });
      this.reset();
    }

    reset(cursor = -1) {
      this.cursor = cursor;
      this.candidate = null;
      this.history = [];
      this.partial = "";
      this.unmatched = null;
      this.misses = 0;
    }

    accept(text, final) {
      if (!text || (!final && text === this.partial)) return -1;
      const phrase = [...this.history, ...tokens(text).map(word => word.key)].slice(-10);
      this.partial = final ? "" : text;
      if (final) this.history = phrase;
      const previousCandidate = this.candidate;
      this.candidate = null;
      const { index } = this.find(phrase);
      this.unmatched = null;
      if (index < 0) {
        this.misses++;
        if (phrase.length >= 3 && (this.cursor < 0 || this.misses >= 3 || final)) {
          this.unmatched = phrase;
        }
        return -1;
      }
      this.misses = 0;
      if (index === this.cursor) return -1;
      // Vosk can briefly replace an entire phrase before correcting it.
      // Require a second hypothesis nearby before moving to a distant line.
      if (!final && this.cursor >= 0 && Math.abs(index - this.cursor) >= 10 &&
          (previousCandidate == null || Math.abs(index - previousCandidate) > 5)) {
        this.candidate = index;
        return -1;
      }
      this.cursor = index;
      return index;
    }

    // Probe other chapters without changing their cursors. A short local
    // continuation or a common pair of words cannot cause a chapter change.
    find(phrase, otherChapter = false) {
      const cursor = otherChapter ? -1 : this.cursor;
      const last = phrase.at(-1);
      const positions = this.positions.get(last) || [];

      // A short word is useful next to a known position, but insufficient
      // evidence for a jump across the chapter. Wait on ambiguous phrases.
      let best = -1, high = 0;
      for (const end of positions) {
        const distance = end - cursor;
        const local = cursor >= 0 && distance >= 0 && distance <= 5;
        // A shorter revision of the same partial should not rewind a line.
        if (distance < 0 && distance > -10) continue;
        let score = Math.min(4, last.length);
        let matches = 1;
        let misses = 0;
        for (let i = end - 1, j = phrase.length - 2; i >= 0 && j >= 0 && misses < 2; i--, j--) {
          if (this.words[i].key === phrase[j]) {
            matches++;
            score += Math.min(4, phrase[j].length);
            misses = 0;
          } else {
            // Allow an extra or omitted word, or one wrong transcription.
            if (this.words[i - 1]?.key === phrase[j]) j++;
            else if (this.words[i].key === phrase[j - 1]) i++;
            misses++;
            score--;
          }
        }
        if (otherChapter) {
          if (matches < 3 || score < 10) continue;
        } else if (local) {
          if (distance > 2 && matches < 2 && last.length < 4) continue;
          score += 6 - distance;
        } else if (cursor < 0) {
          // Two plausible words can still point to the wrong paragraph
          // when searching a full lesson after a reload or a seek.
          const pair = this.words.length < 500 && phrase.length === 2 && matches === 2 && score >= 6;
          if (!pair && matches < Math.min(3, this.words.length)) continue;
          if (this.words.length >= 500 && score < 8) continue;
        } else if (matches < 4 || score < 8) {
          // A longer, unambiguous phrase can correct an early false match.
          continue;
        }
        if (score > high) {
          high = score;
          best = end;
        } else if (score === high) best = -1;
      }
      return { index: best, score: high };
    }

    elsewhere(chapters) {
      if (!this.unmatched) return null;
      let high = 0, match = null;
      for (const chapter of chapters) {
        if (chapter.matcher === this) continue;
        const { index, score } = chapter.matcher.find(this.unmatched, true);
        if (score > high) {
          high = score;
          match = index < 0 ? null : { chapter, index };
        } else if (score === high) match = null;
      }
      return match;
    }
  }

  return { tokens, Matcher };
})();
