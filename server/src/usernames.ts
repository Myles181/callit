import { db } from "./db.js";

// Short word lists for the demo (expand toward ~100 each for production).
const ADJECTIVES = [
  "Lucky", "Calm", "Brave", "Clever", "Swift", "Bold", "Sly", "Jolly", "Nifty",
  "Mighty", "Witty", "Snappy", "Zesty", "Breezy", "Cosmic", "Dapper", "Fuzzy",
  "Giddy", "Humble", "Icy", "Jumpy", "Keen", "Lively", "Merry", "Nimble",
  "Plucky", "Quirky", "Rowdy", "Sunny", "Tidy", "Upbeat", "Vivid", "Wily",
  "Zany", "Spicy", "Peppy", "Groovy", "Chill", "Noble", "Royal",
];

const ANIMALS = [
  "Pangolin", "Otter", "Falcon", "Panda", "Lynx", "Gecko", "Heron", "Badger",
  "Marmot", "Quokka", "Tapir", "Walrus", "Yak", "Zebra", "Ibex", "Koala",
  "Lemur", "Narwhal", "Ocelot", "Puffin", "Raven", "Stoat", "Toucan", "Urchin",
  "Viper", "Wombat", "Axolotl", "Bison", "Cobra", "Dingo", "Egret", "Ferret",
  "Gazelle", "Hare", "Iguana", "Jaguar", "Kiwi", "Llama", "Moose", "Newt",
];

function randInt(n: number): number {
  return Math.floor(Math.random() * n);
}

export function randomUsername(): string {
  const adj = ADJECTIVES[randInt(ADJECTIVES.length)];
  const animal = ANIMALS[randInt(ANIMALS.length)];
  const digits = randInt(100).toString().padStart(2, "0");
  return `${adj}${animal}${digits}`;
}

const existsStmt = db.prepare("SELECT 1 FROM users WHERE username_lc = ?");

/** Generate a username that is unique (case-insensitive) in the users table. */
export function uniqueUsername(): string {
  for (let i = 0; i < 50; i++) {
    const name = randomUsername();
    if (!existsStmt.get(name.toLowerCase())) return name;
  }
  // Fall back to a longer suffix if we somehow keep colliding.
  return `${randomUsername()}${randInt(1000)}`;
}
