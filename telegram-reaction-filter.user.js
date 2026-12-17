// ==UserScript==
// @name         Telegram Web A Reaction Filter
// @namespace    local.telegram-reaction-filter
// @version      1.0.0
// @description  Filter channel reactions globally or in one selected channel, with All/Less controls.
// @match        https://web.telegram.org/a/*
// @run-at       document-start
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_addStyle
// @grant        window.onurlchange
// ==/UserScript==

// 启动 Telegram Web A 回应过滤器。
(() => {
  'use strict';

  if (window.location.hostname !== 'web.telegram.org' || !window.location.pathname.startsWith('/a/')) {
    return;
  }

  const SCRIPT_NAME = 'Telegram Reaction Filter';
  const SETTINGS_KEY = 'telegram-reaction-filter.settings.v1';
  const LOW_ACTIVITY_MAX_COUNT = 15;
  const FEW_REACTION_TYPES_MAX = 4;
  const FEW_TYPES_RULE = { ratio: 0.1, minimumCount: 6 };
  const MANY_TYPES_RULE = { ratio: 0.2, minimumCount: 11 };
  const MOOD_MIN_TOTAL_COUNT = 10;
  const RECENT_POST_GRACE_MS = 5 * 60 * 1000;
  const PAID_STAR_KEY = 'Paid Star';
  const ROUTE_POLL_INTERVAL_MS = 1000;
  const HIDDEN_REACTION_STYLE = '#MiddleColumn .Reactions > button.message-reaction[hidden=""] { display: none !important; }';

  // 项目按用户偏好自定分类，不代表消息语义；未明确归类的歧义表情归中立。
  // 每行：普通表情、Web A 英文名称（兼容常见别名）。未知名称也归中立。
  const REACTION_CATEGORIES = {
    positive: [
      ['❤', 'Red Heart'], ['👍', 'Thumbs Up'], ['🥰', 'Smiling Face with Hearts'],
      ['👏', 'Clapping Hands'], ['🎉', 'Party Popper'], ['🤩', 'Star-Struck'],
      ['👌', 'Okay', 'OK Hand'], ['😍', 'Smiling Face with Heart-Eyes', 'Heart Eyes'],
      ['❤‍🔥', 'Heart on Fire'], ['💯', 'Hundred Points', 'Hundred Points Symbol'],
      ['🏆', 'Trophy'], ['🍾', 'Champagne', 'Bottle with Popping Cork'], ['💋', 'Kiss Mark'],
      ['🤝', 'Handshake'], ['🤗', 'Hugging Face', 'Smiling Face with Open Hands'],
      ['🫡', 'Saluting Face'], ['🆒', 'Cool Button', 'COOL Button'],
      ['💘', 'Heart with Arrow'], ['😘', 'Face Blowing a Kiss'],
      ['🐳', 'Spouting Whale'], ['🔥', 'Fire'], ['😎', 'Smiling Face with Sunglasses'],
    ],
    grief: [
      ['😢', 'Crying Face'], ['😭', 'Loudly Crying Face'], ['💔', 'Broken Heart'],
      ['😨', 'Fearful Face'], ['🙏', 'Folded Hands'], ['🕊', 'Dove of Peace', 'Dove'],
      ['🫡', 'Saluting Face'],
    ],
    attack: [
      ['🤣', 'Rolling on the Floor Laughing'], ['🥱', 'Yawning Face'], ['🤡', 'Clown Face'],
      ['💩', 'Pile of Poo'], ['🤮', 'Face Vomiting'], ['🖕', 'Middle Finger'],
      ['👎', 'Thumbs Down'], ['😁', 'Beaming Face', 'Beaming Face with Smiling Eyes'],
      ['🤬', 'Face with Symbols on Mouth'], ['😡', 'Pouting Face', 'Enraged Face'],
      ['😴', 'Sleeping Face'], ['🤓', 'Nerd Face'], ['🤪', 'Zany Face'],
      ['🙉', 'Hear-No-Evil Monkey'], ['🙊', 'Speak-No-Evil Monkey'],
      ['👻', 'Ghost'], ['💊', 'Pill'],
    ],
    neutral: [
      ['🤔', 'Thinking Face'], ['🤯', 'Exploding Head'], ['😱', 'Screaming Face', 'Face Screaming in Fear'],
      ['🥴', 'Woozy Face'], ['🌚', 'New Moon Face'], ['🌭', 'Hot Dog'],
      ['⚡', 'High Voltage'], ['🍌', 'Banana'],
      ['🤨', 'Face with Raised Eyebrow'], ['😐', 'Neutral Face'], ['🍓', 'Strawberry'],
      ['😈', 'Smiling Face with Horns'],
      ['👨‍💻', 'Man Technologist'], ['👀', 'Eyes'], ['🎃', 'Jack-O-Lantern'],
      ['🙈', 'See-No-Evil Monkey'], ['😇', 'Smiling Face with Halo'], ['✍', 'Writing Hand'],
      ['🎅', 'Santa Claus'], ['🎄', 'Christmas Tree'], ['☃', 'Snowman'], ['💅', 'Nail Polish'],
      ['🗿', 'Moai'], ['🦄', 'Unicorn'],
      ['👾', 'Alien Monster'], ['🤷‍♂', 'Man Shrugging'], ['🤷', 'Person Shrugging'], ['🤷‍♀', 'Woman Shrugging'],
    ],
  };
  const categoriesByReaction = new Map();
  const normalizeReactionName = (name) => name.replace(/[\uFE0E\uFE0F]/g, '').trim().toLowerCase();
  for (const [category, entries] of Object.entries(REACTION_CATEGORIES)) {
    for (const names of entries) {
      for (const name of names) {
        const normalized = normalizeReactionName(name);
        const list = categoriesByReaction.get(normalized) ?? [];
        if (!list.includes(category)) list.push(category);
        categoriesByReaction.set(normalized, list);
      }
    }
  }

  function getReactionCategories(key) {
    return categoriesByReaction.get(normalizeReactionName(key)) ?? ['neutral'];
  }

  function getReactionCategory(key) {
    return getReactionCategories(key)[0];
  }

  // 只用于迁移旧版独立开关；用户首次选择新模式后不再保留旧范围。
  function normalizeLegacySettings(value) {
    const channels = Object.create(null);

    if (value?.channels && typeof value.channels === 'object' && !Array.isArray(value.channels)) {
      for (const [channelKey, enabled] of Object.entries(value.channels)) {
        if (channelKey && typeof enabled === 'boolean') {
          channels[channelKey] = enabled;
        }
      }
    }

    return {
      enabled: typeof value?.enabled === 'boolean' ? value.enabled : true,
      channels,
    };
  }

  // 全局与指定频道模式互斥；无法识别的局部频道保持停用，避免扩大范围。
  function normalizeSettings(value) {
    const moodFilter = typeof value?.moodFilter === 'boolean' ? value.moodFilter : true;
    if (value?.mode === 'channel') {
      return {
        mode: 'channel',
        channelKey: typeof value.channelKey === 'string' && /^-100\d+$/.test(value.channelKey) ? value.channelKey : null,
        moodFilter,
      };
    }

    const result = { mode: 'global', channelKey: null, moodFilter };
    const legacy = normalizeLegacySettings(value?.legacySettings ?? (value?.mode ? null : value));
    if (!legacy.enabled || Object.values(legacy.channels).includes(false)) {
      // 保守保留旧的禁用范围，直到用户明确选择全局；不会静默重新启用。
      result.legacySettings = legacy;
    }
    return result;
  }

  const settingsStore = {
    // 读取已保存的过滤设置。
    read() {
      try {
        if (typeof GM_getValue !== 'function') {
          return normalizeSettings(null);
        }
        return normalizeSettings(GM_getValue(SETTINGS_KEY, null));
      } catch (error) {
        console.warn(`[${SCRIPT_NAME}] Could not read settings; using defaults.`, error);
        return normalizeSettings(null);
      }
    },

    // 保存过滤设置。
    write(value) {
      try {
        if (typeof GM_setValue !== 'function') {
          console.warn(`[${SCRIPT_NAME}] Tampermonkey storage is unavailable; settings were not saved.`);
          return false;
        }
        GM_setValue(SETTINGS_KEY, normalizeSettings(value));
        return true;
      } catch (error) {
        console.warn(`[${SCRIPT_NAME}] Could not save settings.`, error);
        return false;
      }
    },
  };

  const originalPresentation = new WeakMap();
  const managedMessages = new Map();
  const allControls = new WeakMap();
  const expandedMessageKeys = new Set();
  const ownedButtons = new WeakSet();
  let styleElement = null;
  let styleInjected = false;

  // 自带隐藏样式，避免仅依赖宿主页面对 [hidden] 的样式定义；优先使用 GM_addStyle 兼容 CSP。
  function ensureStyleSheet() {
    if (styleInjected) {
      return;
    }
    if (typeof GM_addStyle === 'function') {
      try {
        styleElement = GM_addStyle(HIDDEN_REACTION_STYLE) ?? null;
        styleInjected = true;
        return;
      } catch (error) {
        console.warn(`[${SCRIPT_NAME}] Could not inject style via GM_addStyle; falling back to <style>.`, error);
      }
    }
    const container = document.head ?? document.documentElement;
    if (!container || typeof document.createElement !== 'function') {
      return;
    }
    styleElement = document.createElement('style');
    styleElement.textContent = HIDDEN_REACTION_STYLE;
    container.appendChild(styleElement);
    styleInjected = true;
  }

  // 对最终值做差量更新，避免重复恢复再隐藏造成多余样式失效。
  function setAttributeIfChanged(element, name, value) {
    if (element.getAttribute(name) === value) return;
    if (value === null) element.removeAttribute(name);
    else element.setAttribute(name, value);
  }

  function setStyleIfChanged(element, name, value, priority = '') {
    if (element.style.getPropertyValue(name) === value
      && element.style.getPropertyPriority(name) === priority) return;
    if (value) element.style.setProperty(name, value, priority);
    else element.style.removeProperty(name);
  }

  // 使用频道和消息标识保存展开状态，允许 Telegram 替换消息节点。
  function getMessageKey(message, channelKey) {
    return channelKey && /^message-\d+$/.test(message.id ?? '') ? `${channelKey}:${message.id}` : null;
  }

  // 移除脚本按钮；重绘相同消息时可以保留展开选择。
  function removeAllControl(message, preserveExpanded = false) {
    const control = allControls.get(message);
    if (!control) {
      return;
    }
    control.button.remove();
    if (!preserveExpanded) {
      expandedMessageKeys.delete(control.key);
    }
    allControls.delete(message);
  }

  // 将 All 按钮的高度、圆角、文字和颜色匹配到当前原生回应按钮。
  function readAllButtonStyle(referenceButton) {
    const styles = {
      display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
      'box-sizing': 'border-box', 'flex-shrink': '0', height: '32px',
      'padding-top': '0px', 'padding-bottom': '0px', 'padding-left': '12px', 'padding-right': '12px',
      'border-radius': '999px', 'border-width': '0px', 'border-style': 'none',
      'background-color': 'rgba(51, 144, 236, 0.1)', color: 'rgb(51, 144, 236)',
      'font-family': 'sans-serif', 'font-size': '14px', 'font-weight': '600',
      cursor: 'pointer', 'user-select': 'none',
    };
    const referenceStyle = window.getComputedStyle(referenceButton);
    for (const name of [
      'box-sizing', 'height', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
      'border-radius', 'border-width', 'border-style', 'border-color', 'background-color', 'color', 'font-family',
      'font-size', 'font-weight', 'line-height', 'letter-spacing', 'box-shadow',
    ]) {
      const value = referenceStyle.getPropertyValue?.(name);
      if (value && value !== 'auto') {
        styles[name] = value;
      }
    }
    const rawHeight = referenceStyle.getPropertyValue?.('height') ?? '';
    const heightMatch = rawHeight.match(/^(\d+(?:\.\d+)?)px$/);
    const parsedHeight = heightMatch ? Number(heightMatch[1]) : 0;
    const height = parsedHeight > 0 ? parsedHeight : 32;
    styles['min-width'] = `${Math.ceil(height * 1.4)}px`;
    return styles;
  }

  // 只为有隐藏表情的消息添加 All；保持按钮位置和事件处理幂等。
  function updateAllControl(message, channelKey, visibleCount, presentation) {
    const key = getMessageKey(message, channelKey);
    if (!key) {
      removeAllControl(message);
      return;
    }
    const list = presentation?.list;
    if (!list || !presentation.allStyle) {
      removeAllControl(message);
      return;
    }

    let control = allControls.get(message);
    if (control && (control.key !== key || control.list !== list)) {
      removeAllControl(message, true);
      control = null;
    }
    if (!control) {
      const button = document.createElement('button');
      ownedButtons.add(button);
      button.type = 'button';
      button.className = 'tgrf-all-button';
      button.textContent = 'All';
      button.addEventListener('pointerdown', (event) => event.stopPropagation());
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const currentChannelKey = pageAdapter.getCurrentChannelKey();
        const currentKey = getMessageKey(message, currentChannelKey);
        if (currentKey !== key || !isChannelEnabled(currentChannelKey)
          || !pageAdapter.isChannelPost(message, currentChannelKey)
          || message.querySelector('.Reactions') !== list || button.parentElement !== list) {
          scheduleReconcile();
          return;
        }
        if (expandedMessageKeys.has(currentKey)) {
          expandedMessageKeys.delete(currentKey);
        } else {
          expandedMessageKeys.add(currentKey);
        }
        scheduleReconcile();
      });
      control = { button, key, list };
      allControls.set(message, control);
    }

    const { button } = control;
    for (const [name, value] of Object.entries(presentation.allStyle)) {
      setStyleIfChanged(button, name, value);
    }
    const expanded = expandedMessageKeys.has(key);
    const label = expanded ? 'Less' : 'All';
    // 相同文本不重复写入，避免自身变更再次触发文档观察器。
    if (button.textContent !== label) {
      button.textContent = label;
    }
    setAttributeIfChanged(button, 'aria-expanded', String(expanded));
    setAttributeIfChanged(button, 'aria-label', expanded ? '收起表情并恢复筛选' : '查看全部表情');
    setAttributeIfChanged(button, 'title', expanded ? '点击收起并恢复筛选' : '点击查看全部表情');
    setStyleIfChanged(button, 'order', String(visibleCount));
    const trailingChild = Array.from(list.children)
      .find((child) => child !== button && !child.matches('button.message-reaction')) ?? null;
    if (button.parentElement !== list || button.nextElementSibling !== trailingChild) {
      list.insertBefore(button, trailingChild);
    }
  }

  // 记录节点当前的隐藏和排序样式。
  function rememberPresentation(element) {
    if (!originalPresentation.has(element)) {
      originalPresentation.set(element, {
        hidden: element.getAttribute('hidden'),
        order: element.style.getPropertyValue('order'),
        orderPriority: element.style.getPropertyPriority('order'),
      });
    }
    return originalPresentation.get(element);
  }

  // 将记录的显示样式应用到节点。
  function applySavedPresentation(element, saved) {
    setAttributeIfChanged(element, 'hidden', saved.hidden);
    setStyleIfChanged(element, 'order', saved.order, saved.orderPriority);
  }

  // 恢复节点原来的显示样式。
  function restorePresentation(element) {
    const saved = originalPresentation.get(element);
    if (!saved) {
      return;
    }
    applySavedPresentation(element, saved);
    originalPresentation.delete(element);
  }

  // 获取回应按钮对应的表情名称。
  function getReactionKey(button) {
    const names = Array.from(button.querySelectorAll('img.media[alt]'))
      .map((image) => image.alt.trim())
      .filter(Boolean);
    if (names.length === 1) {
      return names[0];
    }
    if (names.length === 0 && button.querySelector('img[src*="/assets/star-"]')) {
      return PAID_STAR_KEY;
    }
    return null;
  }

  function parseDateTimeString(raw) {
    const firstLine = String(raw ?? '').split(/\r?\n/)[0].trim();
    if (!firstLine) {
      return null;
    }
    const cleaned = firstLine.replace(/^(?:sent(?:\s+at)?|发送于)\s*[:：]?\s*/i, '').trim();
    const zhMatch = cleaned.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (zhMatch) {
      const timestamp = new Date(
        Number(zhMatch[1]),
        Number(zhMatch[2]) - 1,
        Number(zhMatch[3]),
        Number(zhMatch[4]),
        Number(zhMatch[5]),
        Number(zhMatch[6] ?? 0),
      ).getTime();
      return Number.isFinite(timestamp) ? timestamp : null;
    }
    if (/\b\d{4}\b/.test(cleaned)) {
      const parsed = Date.parse(cleaned);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
    return null;
  }

  function parseTodayTimeString(raw, nowMs) {
    const match = String(raw ?? '').trim().match(/^(\d{1,2}):(\d{2})(?:\s*(am|pm))?$/i);
    if (!match) {
      return null;
    }
    let hour = Number(match[1]);
    const minute = Number(match[2]);
    const meridiem = match[3]?.toLowerCase();
    if (minute > 59 || (meridiem ? (hour < 1 || hour > 12) : hour > 23)) {
      return null;
    }
    if (meridiem === 'am' && hour === 12) hour = 0;
    else if (meridiem === 'pm' && hour < 12) hour += 12;
    const now = new Date(nowMs);
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0).getTime();
  }

  function isRecentTimestamp(timestampMs, nowMs = Date.now()) {
    if (!Number.isFinite(timestampMs)) {
      return false;
    }
    const ageMs = nowMs - timestampMs;
    return ageMs >= -60_000 && ageMs < RECENT_POST_GRACE_MS;
  }

  const pageAdapter = {
    // 识别当前频道并返回频道标识；仅读取主栏头部状态，避免误读侧栏或非活动转场页。
    getCurrentChannelKey() {
      const match = window.location.hash.match(/^#(-100\d+)$/);
      if (!match) {
        return null;
      }
      const header = document.querySelector('#MiddleColumn .MiddleHeader');
      const statusElement = header
        ? (header.querySelector('.Transition_slide-active .ChatInfo .status')
          ?? Array.from(header.querySelectorAll('.ChatInfo .status'))
            .find((element) => !element.closest?.('.Transition_slide-inactive')))
        : document.querySelector('#MiddleColumn .ChatInfo .status');
      const status = statusElement && !statusElement.closest?.('.Transition_slide-inactive')
        ? statusElement.textContent?.trim() ?? ''
        : '';
      const looksLikeSubscriberStatus = /\bsubscribers?\b|订阅者|订阅人数/i.test(status);
      return looksLikeSubscriberStatus ? match[1] : null;
    },

    // 获取当前页面已加载的消息节点。
    getMessages() {
      return Array.from(document.querySelectorAll('.Message[id^="message-"]'));
    },

    // 只处理当前频道的正文列表，排除评论线程和过渡中的其他列表。
    isChannelPost(message, channelKey) {
      const messageList = message.closest('.MessageList');
      return Boolean(message.closest('#MiddleColumn'))
        && messageList?.dataset.listKey === `${channelKey}_-1_thread`;
    },

    // 读取消息发布时间（毫秒时间戳）；无法可靠识别时返回 null。
    getMessageTimestamp(message, nowMs = Date.now()) {
      const timeElement = message.querySelector?.('.MessageMeta .message-time')
        ?? message.querySelector?.('.MessageMeta');
      if (!timeElement) {
        return null;
      }
      const rawDataTs = timeElement.dataset?.timestamp ?? timeElement.getAttribute?.('data-timestamp');
      if (rawDataTs && /^\d+$/.test(String(rawDataTs).trim())) {
        const numeric = Number(rawDataTs);
        return numeric < 1e12 ? numeric * 1000 : numeric;
      }
      const dateTimeAttr = timeElement.getAttribute?.('datetime');
      if (dateTimeAttr) {
        const parsed = Date.parse(dateTimeAttr);
        if (Number.isFinite(parsed)) {
          return parsed;
        }
      }
      const title = timeElement.getAttribute?.('title');
      if (title) {
        const parsed = parseDateTimeString(title);
        if (parsed !== null) {
          return parsed;
        }
      }
      const dateLabel = message.closest?.('.message-date-group')
        ?.querySelector?.('.sticky-date')?.textContent?.trim() ?? '';
      if (/^(?:today|今天)$/i.test(dateLabel)) {
        return parseTodayTimeString(timeElement.textContent, nowMs);
      }
      return null;
    },

    // 读取消息中各类回应的名称和人数。
    getReactionGroups(message, buttons) {
      const reactionList = message.querySelector('.Reactions');
      if (!reactionList) {
        return [];
      }

      buttons ??= Array.from(reactionList.children)
        .filter((child) => child.matches('button.message-reaction'));
      const groups = [];

      for (const button of buttons) {
        const key = getReactionKey(button);
        const countElement = button.lastElementChild;
        const countText = countElement?.textContent?.trim() ?? '';
        if (!key || countElement?.tagName !== 'SPAN' || !/^\d+$/.test(countText)) {
          return null;
        }

        const count = Number(countText);
        if (!Number.isSafeInteger(count)) {
          return null;
        }
        groups.push({ key, count });
      }

      return groups;
    },

    // 按指定顺序显示回应并隐藏其余回应。
    showOnlyReactions(message, reactionKeys, presentation) {
      const { list: reactionList, groups, buttons, children, supportedLayout } = presentation;
      if (!reactionList || !supportedLayout) return false;
      if (!groups || groups.length < reactionKeys.length) {
        return false;
      }
      const orderByKey = new Map(reactionKeys.map((key, index) => [key, index]));
      if (orderByKey.size !== reactionKeys.length || reactionKeys.some((key) => !groups.some((group) => group.key === key))) {
        return false;
      }
      managedMessages.set(message, reactionList);

      buttons.forEach((button, index) => {
        const saved = rememberPresentation(button);
        const key = groups[index].key;
        const displayOrder = orderByKey.get(key);
        setStyleIfChanged(button, 'order', String(displayOrder ?? reactionKeys.length + index));
        setAttributeIfChanged(button, 'hidden', displayOrder === undefined ? (saved.hidden ?? '') : saved.hidden);
      });

      let trailingOrder = reactionKeys.length + buttons.length;
      for (const child of children) {
        if (!child.matches('button.message-reaction')) {
          const saved = rememberPresentation(child);
          setAttributeIfChanged(child, 'hidden', saved.hidden);
          setStyleIfChanged(child, 'order', String(trailingOrder));
          trailingOrder += 1;
        }
      }
      return true;
    },

    // 恢复一条消息回应区域的原始显示样式。
    restoreMessage(message, preserveExpanded = false) {
      removeAllControl(message, preserveExpanded);
      const reactionList = message.querySelector('.Reactions');
      const previousList = managedMessages.get(message);
      for (const list of new Set([reactionList, previousList])) {
        for (const child of Array.from(list?.children ?? [])) {
          restorePresentation(child);
        }
      }
      managedMessages.delete(message);
    },

    // 恢复所有消息回应区域的原始显示样式。
    restoreAll() {
      for (const message of new Set([...this.getMessages(), ...managedMessages.keys()])) {
        this.restoreMessage(message);
      }
    },
  };

  // 判断新闻情绪定性：仅使用 positive / grief / attack 三类票数，🫡 按 0.5 po + 0.5 gr 计票。
  // 返回：{ status: 'pure_neutral' | 'classified' | 'unclassified', mood: 'positive' | 'grief' | 'attack' | null }
  function classifyNewsMood(rankedGroups) {
    const moodTotals = { positive: 0, grief: 0, attack: 0 };
    let neutralTotal = 0;

    for (const { group } of rankedGroups) {
      const categories = getReactionCategories(group.key);
      const moodCategories = categories.filter((category) => category !== 'neutral');
      if (moodCategories.length === 0) {
        neutralTotal += group.count;
      } else {
        const share = group.count / moodCategories.length;
        for (const category of moodCategories) {
          moodTotals[category] += share;
        }
      }
    }

    const moodTotal = moodTotals.positive + moodTotals.grief + moodTotals.attack;
    const totalCount = moodTotal + neutralTotal;

    // 纯吃瓜贴（情绪票占比 < 40%，即中立占 60% 以上）：取消屏蔽。
    if (totalCount > 0 && moodTotal * 5 < totalCount * 2) {
      return { status: 'pure_neutral', mood: null };
    }

    if (moodTotal < MOOD_MIN_TOTAL_COUNT) {
      return { status: 'unclassified', mood: null };
    }

    const moodEntries = Object.entries(moodTotals).sort((left, right) => right[1] - left[1]);
    const [topMood, topMoodCount] = moodEntries[0];
    if (topMoodCount * 10 >= moodTotal * 7) {
      return { status: 'classified', mood: topMood };
    }

    return { status: 'unclassified', mood: null };
  }

  // 根据情绪定性与比例规则筛选可见回应，并将星星付费回应置于首位。
  function selectVisibleReactions(reactionGroups, moodFilter = false, options = {}) {
    if (!Array.isArray(reactionGroups)) {
      return null;
    }

    const seenKeys = new Set();
    const validGroups = [];

    for (let index = 0; index < reactionGroups.length; index += 1) {
      const group = reactionGroups[index];
      if (!group || typeof group.key !== 'string' || group.key.length === 0) {
        return null;
      }
      if (!Number.isSafeInteger(group.count) || group.count < 0 || seenKeys.has(group.key)) {
        return null;
      }
      seenKeys.add(group.key);
      validGroups.push({ group, index });
    }

    const rankedGroups = validGroups.filter(({ group }) => group.key !== PAID_STAR_KEY);
    const forcedGroups = validGroups.filter(({ group }) => group.key === PAID_STAR_KEY);

    // 刚发 5 分钟以内的消息取消屏蔽，保留全部回应。
    if (options.isRecent) {
      return [...forcedGroups, ...rankedGroups].map(({ group }) => group);
    }

    const highestCount = rankedGroups.reduce((highest, { group }) => Math.max(highest, group.count), 0);

    if (moodFilter) {
      const classification = classifyNewsMood(rankedGroups);
      if (classification.status === 'pure_neutral') {
        return [...forcedGroups, ...rankedGroups].map(({ group }) => group);
      }
      if (classification.status === 'classified') {
        const dominantMood = classification.mood;
        const kept = rankedGroups.filter(({ group }) => {
          const categories = getReactionCategories(group.key);
          return categories.includes(dominantMood) || categories.includes('neutral');
        });
        if (kept.length < rankedGroups.length || highestCount > LOW_ACTIVITY_MAX_COUNT) {
          kept.sort((left, right) => right.group.count - left.group.count || left.index - right.index);
        }
        return [...forcedGroups, ...kept].map(({ group }) => group);
      }
    }

    if (highestCount <= LOW_ACTIVITY_MAX_COUNT) {
      return [...forcedGroups, ...rankedGroups]
        .map(({ group }) => group);
    }

    const rule = rankedGroups.length > FEW_REACTION_TYPES_MAX ? MANY_TYPES_RULE : FEW_TYPES_RULE;
    const minimumCount = Math.max(rule.minimumCount, Math.ceil(highestCount * rule.ratio));
    rankedGroups.sort((left, right) => right.group.count - left.group.count || left.index - right.index);
    const selectedGroups = [
      ...forcedGroups,
      ...rankedGroups.filter(({ group }) => group.count >= minimumCount),
    ];

    return selectedGroups
      .map(({ group }) => group);
  }

  let settings = settingsStore.read();
  let lastChannelKey = null;
  let reconcileQueued = false;
  let routeTimer = null;
  let observer = null;
  let usesUrlChange = false;
  let isStopped = false;
  let lastUrl = window.location.href;
  let menuCommandId = null;
  let categoryMenuCommandId = null;
  let menusRegistered = false;

  // 判断当前频道是否启用过滤。
  function isChannelEnabled(channelKey) {
    if (!channelKey) {
      return false;
    }
    if (settings.legacySettings) {
      return settings.legacySettings.enabled && settings.legacySettings.channels[channelKey] !== false;
    }
    return settings.mode === 'global' || settings.channelKey === channelKey;
  }

  // 优先选择当前仍在布局中显示的普通未选中按钮，避免对 display: none 节点读取计算样式。
  function pickReferenceButton(buttons, groups, selectedKeys) {
    const selectedSet = new Set(selectedKeys);
    const isOrdinary = (index) => groups[index].key !== PAID_STAR_KEY;
    const isSelected = (index) => selectedSet.has(groups[index].key);
    const isOriginallyVisible = (button) => (originalPresentation.has(button)
      ? originalPresentation.get(button).hidden
      : button.getAttribute('hidden')) === null;
    const isCurrentlyVisible = (button) => button.getAttribute('hidden') === null;
    const isUnchosen = (button) => !button.classList?.contains('chosen');

    return buttons.find((button, index) => isOrdinary(index) && isSelected(index) && isOriginallyVisible(button) && isCurrentlyVisible(button) && isUnchosen(button))
      ?? buttons.find((button, index) => isOrdinary(index) && isSelected(index) && isOriginallyVisible(button) && isCurrentlyVisible(button))
      ?? buttons.find((button, index) => isOrdinary(index) && isCurrentlyVisible(button) && isUnchosen(button))
      ?? buttons.find((button, index) => isOrdinary(index) && isCurrentlyVisible(button))
      ?? buttons.find((button) => isCurrentlyVisible(button))
      ?? buttons.find((button, index) => isOrdinary(index) && isSelected(index) && isOriginallyVisible(button))
      ?? buttons.find((button, index) => isSelected(index) && isOriginallyVisible(button))
      ?? buttons.find((_, index) => isOrdinary(index))
      ?? buttons[0]
      ?? null;
  }

  // 同一轮先读取所有消息的布局，再统一写入，避免每条消息交替读写触发布局。
  function readPresentation(list, buttons, groups, selectedKeys, needsAll) {
    if (!list) return { list, groups, buttons, supportedLayout: false };
    const layout = window.getComputedStyle(list);
    const supportedLayout = layout.display === 'flex' && layout.flexDirection === 'row' && layout.direction === 'ltr';
    const presentation = {
      list, groups, buttons, supportedLayout,
      children: Array.from(list.children).filter((child) => !ownedButtons.has(child)),
    };
    if (needsAll && supportedLayout) {
      const referenceButton = pickReferenceButton(buttons, groups, selectedKeys);
      if (referenceButton) {
        if (referenceButton.getAttribute('hidden') === null) {
          presentation.allStyle = readAllButtonStyle(referenceButton);
        } else {
          // 候选按钮当前全部隐藏，等本轮写入取消 hidden 后再批量读取样式。
          presentation.referenceButton = referenceButton;
        }
      }
    }
    return presentation;
  }

  // 根据当前频道和用户设置更新所有消息的回应显示。
  function reconcile() {
    const channelKey = pageAdapter.getCurrentChannelKey();

    if (!channelKey) {
      expandedMessageKeys.clear();
      if (lastChannelKey !== null) {
        pageAdapter.restoreAll();
        lastChannelKey = null;
      }
      return;
    }

    if (channelKey !== lastChannelKey) {
      expandedMessageKeys.clear();
      pageAdapter.restoreAll();
      lastChannelKey = channelKey;
    }

    if (!isChannelEnabled(channelKey)) {
      expandedMessageKeys.clear();
      pageAdapter.restoreAll();
      return;
    }

    ensureStyleSheet();

    const messages = pageAdapter.getMessages();
    if (!Array.isArray(messages)) {
      return;
    }

    const updates = [];
    const deferredAllControls = [];
    const currentMessages = new Set(messages);
    for (const managedMessage of managedMessages.keys()) {
      if (!currentMessages.has(managedMessage)) {
        updates.push(() => pageAdapter.restoreMessage(managedMessage, true));
      }
    }
    for (const message of messages) {
      if (!pageAdapter.isChannelPost(message, channelKey)) {
        updates.push(() => pageAdapter.restoreMessage(message));
        continue;
      }

      const messageKey = getMessageKey(message, channelKey);
      const control = allControls.get(message);
      const list = message.querySelector?.('.Reactions');
      let restored = false;
      if ((control && (control.key !== messageKey || control.list !== list))
        || (managedMessages.has(message) && managedMessages.get(message) !== list)) {
        updates.push(() => pageAdapter.restoreMessage(message, true));
        restored = true;
      }

      const buttons = Array.from(list?.children ?? []).filter((child) => child.matches('button.message-reaction'));
      const reactionGroups = pageAdapter.getReactionGroups(message, buttons);
      const isRecent = isRecentTimestamp(pageAdapter.getMessageTimestamp(message));
      const selectedGroups = selectVisibleReactions(reactionGroups, settings.moodFilter, { isRecent });
      const expanded = Boolean(messageKey && expandedMessageKeys.has(messageKey));

      if (selectedGroups === null) {
        // 未展开时保留旧过滤状态避免闪现；用户已展开或刚点击 All/Less 时恢复显示，避免隐藏项被锁死。
        if (!restored && (expanded || control?.button.getAttribute('aria-expanded') === 'true')
          && (control || managedMessages.has(message))) {
          updates.push(() => pageAdapter.restoreMessage(message, true));
        }
        continue;
      }

      const hasHiddenReactions = selectedGroups.length < reactionGroups.length;
      const visibleGroups = expanded && hasHiddenReactions
        ? [
          ...reactionGroups.filter(({ key }) => key === PAID_STAR_KEY),
          ...reactionGroups.filter(({ key }) => key !== PAID_STAR_KEY)
            .sort((left, right) => right.count - left.count),
        ]
        : selectedGroups;
      const selectedKeys = visibleGroups.map(({ key }) => key);
      const needsReordering = selectedKeys.some((key, index) => key !== reactionGroups[index]?.key);
      if (hasHiddenReactions || needsReordering) {
        const presentation = readPresentation(list, buttons, reactionGroups, selectedKeys, hasHiddenReactions);
        updates.push(() => {
          const applied = pageAdapter.showOnlyReactions(message, selectedKeys, presentation);
          if (applied && hasHiddenReactions) {
            if (!presentation.allStyle && presentation.referenceButton) {
              deferredAllControls.push({ message, channelKey, visibleCount: selectedKeys.length, presentation });
            } else {
              updateAllControl(message, channelKey, selectedKeys.length, presentation);
            }
          } else if (applied) {
            removeAllControl(message, true);
          } else {
            pageAdapter.restoreMessage(message);
          }
        });
      } else if (!restored) {
        updates.push(() => pageAdapter.restoreMessage(message, true));
      }
    }
    for (const applyUpdate of updates) applyUpdate();
    if (deferredAllControls.length > 0) {
      for (const item of deferredAllControls) {
        item.presentation.allStyle = readAllButtonStyle(item.presentation.referenceButton);
      }
      for (const item of deferredAllControls) {
        updateAllControl(item.message, item.channelKey, item.visibleCount, item.presentation);
      }
    }
  }

  // 安排一次回应显示更新。
  function scheduleReconcile() {
    if (isStopped || reconcileQueued) {
      return;
    }

    reconcileQueued = true;
    Promise.resolve().then(() => {
      reconcileQueued = false;
      if (isStopped) {
        return;
      }
      runReconcile();
    });
  }

  function mutationElement(node) {
    return node?.nodeType === 3 ? node.parentElement : node;
  }

  function isOwnedNode(node) {
    const element = mutationElement(node);
    return Boolean(element && (element === styleElement || ownedButtons.has(element)
      || ownedButtons.has(element.closest?.('button.tgrf-all-button'))));
  }

  function hasRelevantStructure(node) {
    const element = mutationElement(node);
    return Boolean(element?.matches?.('.Message, .MessageList, .Reactions, .ChatInfo, #MiddleColumn, style, link[rel~="stylesheet"]')
      || element?.querySelector?.('.Message, .MessageList, .Reactions, .ChatInfo, #MiddleColumn, style, link[rel~="stylesheet"]'));
  }

  // 侧栏文字、无关图片及脚本自己的按钮变化不需要重新扫描全部消息。
  function handleMutations(records) {
    for (const record of records) {
      const target = mutationElement(record.target);
      if (isOwnedNode(target)) continue;
      if (record.type === 'childList') {
        const changed = [...record.addedNodes, ...record.removedNodes];
        if (changed.length && changed.every(isOwnedNode)) continue;
        if (target?.closest?.('.Reactions, .ChatInfo, style') || changed.some(hasRelevantStructure)) {
          scheduleReconcile();
          return;
        }
      } else if (record.type === 'characterData') {
        if (target?.closest?.('.Reactions, .ChatInfo, style')) {
          scheduleReconcile();
          return;
        }
      } else if (record.type === 'attributes') {
        const name = record.attributeName;
        if (name === 'alt' || name === 'src') {
          if (!target?.closest?.('.Reactions')) continue;
        } else if (name === 'href' || name === 'rel' || name === 'media' || name === 'disabled') {
          if (target?.tagName !== 'LINK' && target?.tagName !== 'STYLE') continue;
        } else if (!(target?.tagName === 'HTML' || target?.tagName === 'BODY'
          || target?.closest?.('.Reactions, .ChatInfo') || hasRelevantStructure(target)
          || (name === 'class' && /(?:^|\s)(?:Message|MessageList|Reactions|ChatInfo|status)(?:\s|$)/.test(record.oldValue ?? ''))
          || (name === 'id' && /^(?:MiddleColumn|message-\d+)$/.test(record.oldValue ?? '')))) {
          continue;
        }
        scheduleReconcile();
        return;
      }
    }
  }

  // 异步样式表加载完成后重试布局识别；普通图片加载无需扫描。
  function handleResourceLoad(event) {
    if (event.target?.tagName === 'LINK' && event.target.rel?.split(/\s+/).includes('stylesheet')) {
      scheduleReconcile();
    }
  }

  // 立即执行更新；页面尚未形成时可以安全跳过不支持的内容。
  function runReconcile() {
    if (isStopped) {
      return;
    }
    try {
      reconcile();
    } catch (error) {
      console.error(`[${SCRIPT_NAME}] Page update failed; leaving unsupported content unchanged.`, error);
    }
  }

  // 地址变化时立即安排更新，轮询仅作不支持 urlchange 的浏览器的兜底。
  function checkRoute() {
    if (window.location.href !== lastUrl) {
      lastUrl = window.location.href;
      scheduleReconcile();
    }
  }

  function unregisterMenuCommand(commandId) {
    if (commandId == null || typeof GM_unregisterMenuCommand !== 'function') {
      return;
    }
    try {
      GM_unregisterMenuCommand(commandId);
    } catch (error) {
      console.warn(`[${SCRIPT_NAME}] Could not unregister menu command.`, error);
    }
  }

  // 一个范围切换项，加一个独立的同类补充开关；文字表示点击后的操作。
  function registerMenuCommands() {
    if (typeof GM_registerMenuCommand !== 'function') {
      return;
    }

    if (menusRegistered) {
      if (typeof GM_unregisterMenuCommand !== 'function') {
        return;
      }
      unregisterMenuCommand(menuCommandId);
      unregisterMenuCommand(categoryMenuCommandId);
      menuCommandId = null;
      categoryMenuCommandId = null;
      menusRegistered = false;
    }
    const switchToGlobal = settings.mode === 'channel' || Boolean(settings.legacySettings);
    const label = switchToGlobal ? '切换到全局过滤' : '切换到当前频道过滤';
    menuCommandId = GM_registerMenuCommand(label, () => {
      if (isStopped) {
        return;
      }
      // 点击时重新判断页面，不能沿用注册菜单时的频道。
      const toGlobal = settings.mode === 'channel' || Boolean(settings.legacySettings);
      const channelKey = toGlobal ? null : pageAdapter.getCurrentChannelKey();
      if (!toGlobal && !channelKey) {
        window.alert('请先打开要过滤的频道正文，再切换到当前频道过滤。');
        return;
      }
      const nextSettings = { mode: toGlobal ? 'global' : 'channel', channelKey, moodFilter: settings.moodFilter };
      if (!settingsStore.write(nextSettings)) {
        window.alert('设置保存失败，过滤模式未改变。请稍后重试。');
        return;
      }
      settings = nextSettings;
      expandedMessageKeys.clear();
      registerMenuCommands();
      runReconcile();
    });
    const categoryLabel = settings.moodFilter ? '关闭情绪定性屏蔽' : '开启情绪定性屏蔽';
    categoryMenuCommandId = GM_registerMenuCommand(categoryLabel, () => {
      if (isStopped) return;
      const nextSettings = { ...settings, moodFilter: !settings.moodFilter };
      if (!settingsStore.write(nextSettings)) {
        window.alert('设置保存失败，情绪定性屏蔽开关未改变。请稍后重试。');
        return;
      }
      settings = nextSettings;
      expandedMessageKeys.clear();
      registerMenuCommands();
      runReconcile();
    });
    menusRegistered = true;
  }

  // 启动页面变化监听并应用回应过滤。
  function start() {
    if (isStopped || observer !== null) {
      return;
    }

    ensureStyleSheet();

    observer = new MutationObserver(handleMutations);
    observer.observe(document, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['class', 'data-list-key', 'id', 'alt', 'src', 'href', 'rel', 'media', 'disabled'],
    });

    document.addEventListener('load', handleResourceLoad, true);
    window.addEventListener('resize', scheduleReconcile);
    window.addEventListener('hashchange', checkRoute);
    window.addEventListener('popstate', checkRoute);
    usesUrlChange = window.onurlchange === null;
    if (usesUrlChange) {
      window.addEventListener('urlchange', checkRoute);
    } else {
      routeTimer = window.setInterval(checkRoute, ROUTE_POLL_INTERVAL_MS);
    }

    runReconcile();
    console.info(`[${SCRIPT_NAME}] Page adapter active for supported channels; unsupported or ambiguous reaction data is left unchanged.`);
  }

  // 停止页面监听并恢复回应原始显示。
  function stop() {
    isStopped = true;
    expandedMessageKeys.clear();
    if (routeTimer !== null) {
      window.clearInterval(routeTimer);
      routeTimer = null;
    }
    if (observer !== null) {
      observer.disconnect();
      observer = null;
    }
    window.removeEventListener('hashchange', checkRoute);
    window.removeEventListener('popstate', checkRoute);
    document.removeEventListener('load', handleResourceLoad, true);
    window.removeEventListener('resize', scheduleReconcile);
    if (usesUrlChange) {
      window.removeEventListener('urlchange', checkRoute);
      usesUrlChange = false;
    }
    unregisterMenuCommand(menuCommandId);
    menuCommandId = null;
    unregisterMenuCommand(categoryMenuCommandId);
    categoryMenuCommandId = null;
    menusRegistered = false;
    styleElement?.remove?.();
    styleElement = null;
    styleInjected = false;
    pageAdapter.restoreAll();
  }

  start();
  registerMenuCommands();
  window.addEventListener('pagehide', stop, { once: true });
})();
