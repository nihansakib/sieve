// Muted words. Matches a word with its usual endings, and across scripts by
// sound: "cricket" also finds "ক্রিকেট" and "ক্রিকেটের", and "নির্বাচন" also
// finds "nirbachon".
SCROLLUMA.words = (() => {
  const clean = (text) =>
    (text ?? "").normalize("NFC").toLowerCase().replace(/[\u200b-\u200f\u00ad'’]/g, "");
  const split = (text) => clean(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const isBangla = (word) => /[\u0980-\u09ff]/.test(word);
  const isLatin = (word) => /^[a-z]+$/.test(word);

  // ---- Endings -------------------------------------------------------------

  const byLength = (list) => list.map(clean).sort((a, b) => b.length - a.length);
  const ENDINGS = {
    bangla: byLength([
      "গুলোর", "গুলো", "গুলি", "দের", "েরা", "ের", "ার", "টার", "টির", "টা", "টি",
      "রা", "র", "কে", "তে", "ে", "য়ের", "য়", "ও", "ই",
    ]),
    latin: byLength(["ing", "es", "ed", "s"]),
    // On short words these would turn "care" into "car".
    banglish: byLength(["gulo", "guli", "der", "era", "er", "ta", "ti", "ke", "te", "ra", "r", "e"]),
  };

  // The word itself, and the word without one ending.
  function forms(word) {
    const without = (endings, shortest) =>
      endings
        .filter((end) => word.endsWith(end) && word.length - end.length >= shortest)
        .map((end) => word.slice(0, -end.length));
    if (isBangla(word)) return [word, ...without(ENDINGS.bangla, 3)];
    if (isLatin(word)) return [word, ...without(ENDINGS.latin, 3), ...without(ENDINGS.banglish, 4)];
    return [word];
  }

  // ---- Sound ---------------------------------------------------------------

  // A word becomes its consonants ("bones") and the vowels between them.
  // vowels[0] comes before the first bone, vowels[i] after bone i.
  class Sound {
    bones = [];
    vowels = [""];
    isLoan = false; // An English word with a silent e, like "vote".
    addBone(bone) {
      this.bones.push(bone);
      this.vowels.push("");
    }
    addVowel(vowel) {
      const last = this.vowels.length - 1;
      if (vowel && !this.vowels[last].endsWith(vowel)) this.vowels[last] += vowel;
    }
  }

  const NUKTA = "\u09bc";
  const HASANTA = "\u09cd";
  const BANGLA_BONES = {
    ক: "k", খ: "k", গ: "g", ঘ: "g", ঙ: "n", চ: "c", ছ: "c", জ: "j", ঝ: "j", ঞ: "n",
    ট: "t", ঠ: "t", ড: "d", ঢ: "d", ণ: "n", ত: "t", থ: "t", দ: "d", ধ: "d", ন: "n",
    প: "p", ফ: "f", ব: "b", ভ: "b", ম: "m", য: "j", র: "r", ল: "l", শ: "s", ষ: "s",
    স: "s", হ: "h", ৎ: "t", "ং": "n",
  };
  const BANGLA_VOWELS = {
    ও: "o", "ো": "o", আ: "a", "া": "a", ই: "i", ঈ: "i", "ি": "i", "ী": "i", উ: "u", ঊ: "u", "ু": "u", "ূ": "u",
    এ: "e", "ে": "e", ঐ: "i", "ৈ": "i", ঔ: "u", "ৌ": "u",
  };

  function banglaSound(word) {
    const sound = new Sound();
    const letters = [...word];
    letters.forEach((letter, i) => {
      const joined = letters[i - 1] === HASANTA;
      const before = sound.bones.at(-1);
      if (letter === "ঋ" || letter === "ৃ") {
        sound.addBone("r");
        sound.addVowel("i");
      } else if (letters[i + 1] === NUKTA) {
        // ড় and ঢ় are "r". য় is "y", or "w" after ও as in আওয়ামী.
        if (letter === "য" && letters[i - 1] === "ও") {
          sound.vowels[sound.vowels.length - 1] = sound.vowels.at(-1).slice(0, -1);
          sound.addBone("w");
        } else sound.addBone(letter === "য" ? "y" : "r");
      } else if (letter in BANGLA_VOWELS) {
        sound.addVowel(BANGLA_VOWELS[letter]);
      } else if (letter in BANGLA_BONES) {
        const bone = BANGLA_BONES[letter];
        const silent = letter === "য" || (letter === "ব" && "stdj".includes(before ?? "-")) || bone === before;
        if (!(joined && silent)) sound.addBone(bone);
      }
    });
    return sound;
  }

  const LATIN_PARTS = /tch|chh|ch|kh|gh|jh|th|dh|ph|bh|sh|zh|ck|ng|oo|ee|ea|ou|[a-z]/g;
  const LATIN_BONES = {
    tch: "c", chh: "c", ch: "c", kh: "k", gh: "g", jh: "j", th: "t", dh: "d", ph: "f",
    bh: "b", sh: "s", zh: "j", ck: "k", q: "k", v: "b", z: "j",
  };
  const LATIN_VOWELS = { a: "a", e: "e", i: "i", o: "o", u: "u", oo: "u", ee: "i", ea: "i", ou: "u" };

  function latinSound(word) {
    const sound = new Sound();
    const parts = word.match(LATIN_PARTS) ?? [];
    const startsWithVowel = (part) => /^[aeiou]/.test(part ?? "");
    parts.forEach((part, i) => {
      const next = parts[i + 1];
      const previous = parts[i - 1];
      if (part in LATIN_VOWELS) sound.addVowel(LATIN_VOWELS[part]);
      else if (part === "y" && !(startsWithVowel(next) && (!previous || startsWithVowel(previous)))) sound.addVowel("i");
      else if (part === "x") ["k", "s"].forEach((bone) => sound.addBone(bone));
      else if (part === "ng") {
        sound.addBone("n");
        if (startsWithVowel(next)) sound.addBone("g");
      } else if (part === "c") sound.addBone(/^[eiy]/.test(next ?? "") ? "s" : "k");
      else if (part !== previous) sound.addBone(LATIN_BONES[part] ?? part); // "ll" is one sound.
    });
    return sound;
  }

  // English spelling is loose, so a Latin word can have several sounds.
  function soundsOf(word) {
    if (isBangla(word)) return [banglaSound(word)];
    if (!isLatin(word)) return [];
    const spellings = [...new Set([word, word.replace(/g(?=[ei])/g, "j"), word.replace(/ea/g, "ia")])];
    const sounds = spellings.map(latinSound);
    for (const spelling of spellings) {
      const silentE = spelling.match(/^(.*?)([aeiou]?)([^aeiou])e$/);
      if (!silentE) continue;
      const [, start, vowel, end] = silentE;
      const sound = latinSound(start + (vowel === "a" ? "e" : vowel) + end); // game, vote
      sound.isLoan = true;
      sounds.push(sound);
    }
    return sounds;
  }

  function withoutGlide({ bones, vowels, isLoan }) {
    const sound = new Sound();
    sound.isLoan = isLoan;
    sound.addVowel(vowels[0]);
    bones.forEach((bone, i) => {
      if (bone !== "y") sound.addBone(bone);
      for (const vowel of vowels[i + 1]) sound.addVowel(vowel);
    });
    return sound;
  }

  function vowelCost(a, b) {
    // Bangla often leaves "o" unwritten, and Banglish often skips it.
    [a, b] = [a, b].map((vowel) => vowel.replace("o", ""));
    if (a === b) return 0;
    const pair = [a, b].sort().join("/");
    return pair === "a/e" || pair === "/e" ? 0.5 : 1;
  }

  // The more consonants agree, the more freedom the vowels get. Words with only
  // two need every vowel to agree and at least two of them, or "hot" would mute
  // "হতে" and "bat" would mute "ভাত".
  function soundsLike(a, b) {
    if (a.bones.length < 2 || a.bones.join() !== b.bones.join()) return false;
    if (a.bones.length === 2) {
      const [x, y] = [a, b].map(({ vowels }) => vowels.join(""));
      if (a.vowels.join() === b.vowels.join()) return x.length >= 2 || a.isLoan || b.isLoan;
      // An "o" inside the word may be unwritten (kotha, কথা), but not the last one
      // (kalo is কালো, not কাল).
      return a.vowels.every((vowel, i) => (i < 2 ? vowelCost(vowel, b.vowels[i]) === 0 : vowel === b.vowels[i])) &&
        Math.max(x.length, y.length) >= 2 && /[aeiu]/.test(x);
    }
    const cost = a.vowels.reduce((sum, vowel, i) => sum + vowelCost(vowel, b.vowels[i]), 0);
    return cost <= (a.bones.length >= 5 ? 1.5 : a.bones.length === 4 ? 1 : 0);
  }

  const cache = new Map();
  function soundsOfForms(word) {
    if (!cache.has(word)) {
      if (cache.size > 5000) cache.clear();
      cache.set(word, forms(word).flatMap(soundsOf).flatMap((s) => [s, withoutGlide(s)]));
    }
    return cache.get(word);
  }

  // ---- Matching ------------------------------------------------------------

  function createTest(muted) {
    const sounds = soundsOf(muted).flatMap((s) => [s, withoutGlide(s)]);
    return (word) => {
      if (forms(word).includes(muted)) return true;
      const otherScript = (isBangla(muted) && isLatin(word)) || (isLatin(muted) && isBangla(word));
      return otherScript && soundsOfForms(word).some((a) => sounds.some((b) => soundsLike(a, b)));
    };
  }

  function createAlikeTest(alikes) {
    const tests = new Map(alikes.map((word) => [clean(word), createTest(clean(word))]));
    const known = new Map();
    return (word) => {
      if (tests.has(word)) return true;
      if (known.size > 5000) known.clear();
      if (!known.has(word)) known.set(word, [...tests.values()].some((test) => test(word)));
      return known.get(word);
    };
  }

  // Looks up many words and phrases at once. `entries` are objects with a
  // `phrase`. Returns a function that finds them in a text, as { entry, start, length }.
  // `alikes` are ordinary words that only happen to sound like an entry ("viral"
  // and "বিড়াল"). In a text they never match a `wary` entry by sound.
  function createIndex(entries, alikes = []) {
    const isAlike = createAlikeTest(alikes);
    const exact = new Map(); // first word -> items
    const bySound = new Map(); // its bones -> [{ sound, bangla, item }]
    const add = (map, key, value) => map.set(key, [...(map.get(key) ?? []), value]);
    for (const entry of entries) {
      const [first, ...rest] = split(entry.phrase);
      if (!first) continue;
      const item = { entry, rest: rest.map(createTest) };
      add(exact, first, item);
      for (const s of soundsOf(first)) {
        for (const sound of [s, withoutGlide(s)]) {
          add(bySound, sound.bones.join(), { sound, bangla: isBangla(first), item });
        }
      }
    }
    return (text) => {
      const words = split(text);
      const hits = [];
      words.forEach((word, start) => {
        const items = new Set(forms(word).flatMap((form) => exact.get(form) ?? []));
        const bangla = isBangla(word);
        for (const sound of soundsOfForms(word)) {
          for (const other of bySound.get(sound.bones.join()) ?? []) {
            if (other.bangla === bangla || items.has(other.item) || !soundsLike(sound, other.sound)) continue;
            if (!(other.item.entry.wary && isAlike(word))) items.add(other.item);
          }
        }
        for (const { entry, rest } of items) {
          const fits = start + rest.length < words.length;
          if (fits && rest.every((test, i) => test(words[start + 1 + i]))) {
            hits.push({ entry, start, length: rest.length + 1 });
          }
        }
      });
      return { words, hits };
    };
  }

  // Returns a function that gives the first muted word or phrase in a text.
  function createMatcher(list) {
    const find = createIndex(list.map((phrase) => ({ phrase })));
    return (text) => find(text).hits[0]?.entry.phrase ?? null;
  }

  return { createMatcher, createIndex, split };
})();
