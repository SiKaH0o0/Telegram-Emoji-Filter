# Telegram Emoji Filter

English | [中文](README_ZH.md)

A userscript to filter out-of-place emoji reactions on Telegram Web A channels (born from seeing too many absurd reactions under news posts).

---

## ⚠️ Notes
- **Web only**: Works only on **Telegram Web A** (`https://web.telegram.org/a/`).
- **Channel posts only**: Does not affect comment sections, groups, or private chats. Only changes local display — never sends or modifies reactions.

---

## 📄 Filtering Rules

> Rules are applied in order (not stacked): exceptions are checked first; otherwise **Rule 1** runs first, and **Rule 2** only applies if a post cannot be classified.

### 1. Mood-Based Filtering (Applied first)
Reactions are grouped into **Positive** (e.g. 👍 ❤), **Grief** (e.g. 😢 💔), **Attack** (e.g. 🤡 👎), and **Neutral** (e.g. 👀 🤔).

A post is classified under one mood when reactions clearly lean one way (both conditions met):
- Positive + Grief + Attack ≥ 10 votes, and ≥ 40% of all reactions
- One of the three makes up **≥ 70%** of those mood votes

| Post Mood | Action |
| --- | --- |
| Positive | Hide Attack & Grief; keep all Positive & Neutral |
| Grief | Hide Positive & Attack; keep all Grief & Neutral |
| Attack | Hide Positive & Grief; keep all Attack & Neutral |

<details>
<summary>View full reaction categories (73 standard emojis)</summary>

- **Positive**: ❤ 👍 🥰 👏 🎉 🤩 👌 😍 ❤‍🔥 💯 🏆 🍾 💋 🤝 🤗 🫡 🆒 💘 😘 🐳 🔥 😎
- **Grief**: 😢 😭 💔 😨 🙏 🕊 🫡
- **Attack**: 🤣 🥱 🤡 💩 🤮 🖕 👎 😁 🤬 😡 😴 🤓 🤪 🙉 🙊 👻 💊
- **Neutral**: 🤔 🤯 😱 👀 🌚 🗿 and all other reactions

*(Note: `🫡` belongs to both Positive and Grief, weighted 0.5 each when classifying.)*

</details>

### 2. Count-Ratio Filtering (Fallback when unclassified)

| Condition | Keep Rule |
| --- | --- |
| Top reaction count ≤ 15 | Keep all reactions |
| Top reaction count > 15, > 4 types | Keep reactions ≥ 20% of top count and > 10 |
| Top reaction count > 15, ≤ 4 types | Keep reactions ≥ 10% of top count and > 5 |

### 3. Exceptions (Not Filtered)
- **Posts published within the last 5 minutes**: Keep all reactions.
- **Pure neutral/gossip posts** (Neutral > 60%): Keep all reactions.
- **Paid Stars**: Always kept first and excluded from calculations.

---

## 🛠️ Usage
1. Install a userscript manager such as **Tampermonkey** or **Violentmonkey**.
2. Create a new script and paste the full contents of [`telegram-reaction-filter.user.js`](telegram-reaction-filter.user.js).
3. Filtering is off by default; open any channel you want to filter and click **Enable / Disable Filter in This Channel** in the extension menu to add or remove it (supports multiple channels; menu labels are currently in Chinese).
4. Click `All` / `Less` at the end of a post's reaction bar to expand or collapse hidden reactions for that message.
