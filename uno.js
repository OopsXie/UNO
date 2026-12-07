'use strict';

/**
 * UNO 游戏引擎（服务器权威）
 * 纯逻辑模块，不依赖任何第三方库，可独立测试。
 * 维护全部游戏状态，客户端只上报意图、接收状态渲染。
 */

const COLORS = ['red', 'yellow', 'blue', 'green'];

const COLOR_NAMES = { red: '红', yellow: '黄', blue: '蓝', green: '绿' };
const VALUE_NAMES = {
  draw2: '+2',
  reverse: '反转',
  skip: '跳过',
  wild: '万能',
  wild4: '万能+4',
};

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 10;
const HAND_SIZE = 7;

/** 构建标准牌组；空白牌为可自定义牌，默认不进入本局抽牌堆 */
function buildDeck() {
  const deck = [];
  let id = 0;
  for (const color of COLORS) {
    deck.push({ id: id++, color, value: '0' });
    for (let v = 1; v <= 9; v++) {
      deck.push({ id: id++, color, value: String(v) });
      deck.push({ id: id++, color, value: String(v) });
    }
    for (const action of ['draw2', 'reverse', 'skip']) {
      deck.push({ id: id++, color, value: action });
      deck.push({ id: id++, color, value: action });
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push({ id: id++, color: null, value: 'wild' });
    deck.push({ id: id++, color: null, value: 'wild4' });
  }
  // 4 张空白牌属于 112 张包装内容；官方说明用于替换缺牌或书写自定义规则，默认不加入标准抽牌堆。
  for (let i = 0; i < 4; i++) deck.push({ id: id++, color: null, value: 'blank' });
  return deck;
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** 抽庄家用的点数：数字牌按面值，功能牌按规则牌面分值 */
function pointValue(card) {
  const n = Number(card.value);
  if (!Number.isNaN(n)) return n;
  if (['draw2', 'reverse', 'skip'].includes(card.value)) return 20;
  if (['wild', 'wild4'].includes(card.value)) return 50;
  return 0; // 空白牌仅作替换牌/自定义规则牌时使用
}

class UnoGame {
  /**
   * @param {Array<{id:string, nickname:string}>} players 加入顺序
   */
  constructor(players) {
    this.players = players.map((p) => ({
      id: p.id,
      nickname: p.nickname,
      isHost: p.isHost || false,
      hand: [],
      saidUno: false,
      connected: true,
      wins: 0,
    }));
    this.phase = 'lobby'; // lobby | playing | ended
    this.deck = [];
    this.discard = [];
    this.direction = 1;
    this.currentTurn = -1; // 玩家索引
    this.currentColor = null;
    this.dealer = 0;
    this.winner = null;
    this.log = [];
    this.unoWindow = null; // { playerId, saidUno }
    this.pendingColor = null; // 等待选色的玩家 id（wild / wild4）
    this.pendingChallenge = null; // { challengerId, targetId, previousColor, guilty, handAtPlay }
    this.awaitingDrawPlay = null; // 摸牌后等待决定是否打出的玩家 id
    this.lastDrawnCardId = null;
    this.turnDeadline = null;
  }

  // ==================== 工具 ====================

  getPlayerIndex(id) {
    return this.players.findIndex((p) => p.id === id);
  }

  getPlayer(id) {
    return this.players.find((p) => p.id === id);
  }

  get topCard() {
    return this.discard[this.discard.length - 1] || null;
  }

  get currentPlayer() {
    return this.players[this.currentTurn] || null;
  }

  /** 下一位玩家索引（含方向） */
  nextIndex(from) {
    const n = this.players.length;
    return (from + this.direction + n) % n;
  }

  logEvent(text) {
    this.log.unshift({ text, time: Date.now() });
    if (this.log.length > 50) this.log.pop();
  }

  // ==================== 开局 ====================

  start() {
    if (this.phase === 'playing') return { ok: false, error: '游戏已在进行中' };
    if (this.players.length < MIN_PLAYERS) {
      return { ok: false, error: `至少 ${MIN_PLAYERS} 人才能开始` };
    }

    this.deck = shuffle(buildDeck().filter((card) => card.value !== 'blank'));
    this.discard = [];
    this.direction = 1;
    this.phase = 'playing';
    this.winner = null;
    this.pendingColor = null;
    this.pendingChallenge = null;
    this.awaitingDrawPlay = null;
    this.unoWindow = null;

    // 抽庄家：每人抽一张，数字最大者（功能牌按 0），平局重抽
    this.dealer = this.determineDealer();

    // 发牌：每人 7 张
    for (const p of this.players) {
      p.hand = [];
      p.saidUno = false;
    }
    for (let i = 0; i < HAND_SIZE; i++) {
      for (const p of this.players) {
        p.hand.push(this.deck.pop());
      }
    }

    // 翻起始牌（flipInitialCard 内部已按开局牌规则处理并设置 currentTurn）
    this.flipInitialCard();

    this.currentColor = this.effectiveColor(this.topCard);
    this.setTurnDeadline();

    this.logEvent('游戏开始，' + this.players[this.dealer].nickname + ' 为庄家');
    return { ok: true };
  }

  determineDealer() {
    let candidates = this.players.map((_, i) => i);
    while (candidates.length > 1) {
      let maxVal = -1;
      const winners = [];
      for (const i of candidates) {
        const card = this.deck.pop();
        const val = pointValue(card);
        if (val > maxVal) {
          maxVal = val;
          winners.length = 0;
          winners.push(i);
        } else if (val === maxVal) {
          winners.push(i);
        }
      }
      candidates = winners;
    }
    return candidates[0];
  }

  flipInitialCard() {
    let card = this.deck.pop();
    this.discard.push(card);

    // 万能+4 开局：放回重翻
    while (card.value === 'wild4') {
      this.deck.unshift(card);
      this.discard.pop();
      card = this.deck.pop();
      this.discard.push(card);
    }

    const firstIndex = this.nextIndex(this.dealer);
    const firstPlayer = this.players[firstIndex];
    const dealer = this.players[this.dealer];

    switch (card.value) {
      case 'draw2':
        // 首位玩家抽2并跳过
        this.drawCards(firstIndex, 2);
        this.logEvent('开局翻出 +2，' + firstPlayer.nickname + ' 摸 2 张并跳过');
        this.currentTurn = this.nextIndex(firstIndex);
        break;
      case 'reverse':
        // 庄家先出，方向反转
        this.direction = -1;
        this.logEvent('开局翻出反转牌，庄家先出，方向反转');
        this.currentTurn = this.dealer;
        break;
      case 'skip':
        // 首位被跳过
        this.logEvent('开局翻出跳过牌，' + firstPlayer.nickname + ' 被跳过');
        this.currentTurn = this.nextIndex(firstIndex);
        break;
      case 'wild':
        // 首位选色
        this.pendingColor = firstPlayer.id;
        this.logEvent('开局翻出万能牌，' + firstPlayer.nickname + ' 选择起始颜色');
        this.currentTurn = firstIndex;
        break;
      default:
        this.currentTurn = firstIndex;
        break;
    }
  }

  /** 当前顶牌的有效颜色（万能牌按已定色，否则牌本身颜色） */
  effectiveColor(card) {
    if (!card) return null;
    if (card.value === 'wild' || card.value === 'wild4') return this.currentColor;
    return card.color;
  }

  setTurnDeadline() {
    this.turnDeadline = Date.now() + 45 * 1000;
  }

  // ==================== 出牌合法性 ====================

  /** 判断某张牌能否打出（对当前顶牌） */
  canPlayCard(card) {
    if (this.pendingColor) return false; // 等待选色中，不能出牌
    const top = this.topCard;
    if (!top) return true;

    if (card.value === 'wild') return true;
    if (card.value === 'wild4') {
      // 仅当手中没有与当前颜色相同的牌
      const player = this.getPlayer(this.currentPlayer?.id);
      if (!player) return false;
      return !player.hand.some((c) => c.color === this.currentColor);
    }
    // 颜色 / 数字 / 符号 匹配
    return card.color === this.currentColor || card.value === top.value;
  }

  /** 当前玩家可出的牌 id 列表 */
  playableCards(playerId) {
    const player = this.getPlayer(playerId);
    if (!player || player.id !== this.currentPlayer?.id) return [];
    // 摸牌后等待决定：只允许出刚摸到的那张牌
    const pool = this.awaitingDrawPlay === playerId
      ? player.hand.filter((c) => c.id === this.lastDrawnCardId)
      : player.hand;
    return pool.filter((c) => this.canPlayCard(c)).map((c) => c.id);
  }

  // ==================== 出牌 ====================

  play(playerId, cardId, chosenColor) {
    if (this.phase !== 'playing') return { ok: false, error: '游戏未开始' };
    const player = this.getPlayer(playerId);
    if (!player) return { ok: false, error: '玩家不存在' };

    // 摸牌后出刚摸的牌
    if (this.awaitingDrawPlay === playerId) {
      if (cardId !== this.lastDrawnCardId) {
        return { ok: false, error: '摸牌后只能打出刚摸到的牌' };
      }
      const card = player.hand.find((c) => c.id === cardId);
      if (!card) return { ok: false, error: '牌不存在' };
      if ((card.value === 'wild' || card.value === 'wild4') && !COLORS.includes(chosenColor)) {
        return { ok: false, error: '请选择有效颜色' };
      }
      if (!this.canPlayCard(card)) return { ok: false, error: '这张牌不能打出' };
      this.commitPlay(player, card, chosenColor);
      return { ok: true };
    }

    if (player.id !== this.currentPlayer?.id) return { ok: false, error: '还没轮到你' };
    if (this.unoWindow && this.unoWindow.playerId !== playerId) this.unoWindow = null;
    if (this.pendingColor) return { ok: false, error: '请先选择颜色' };

    const card = player.hand.find((c) => c.id === cardId);
    if (!card) return { ok: false, error: '手中没有这张牌' };
    if (!this.canPlayCard(card)) return { ok: false, error: '这张牌不能打出' };
    if ((card.value === 'wild' || card.value === 'wild4') && !COLORS.includes(chosenColor)) {
      return { ok: false, error: '请选择有效颜色' };
    }

    this.commitPlay(player, card, chosenColor);
    return { ok: true };
  }

  commitPlay(player, card, chosenColor) {
    // +4 质疑必须依据打出前的有效颜色与出牌者当时的手牌判断，
    // 不能在 chosenColor 更新后再用新颜色判断。
    const wild4Evidence = card.value === 'wild4' ? {
      previousColor: this.currentColor,
      guilty: player.hand.some((c) => c.id !== card.id && c.color === this.currentColor),
      handAtPlay: player.hand.filter((c) => c.id !== card.id).map((c) => ({ ...c })),
    } : null;
    player.hand = player.hand.filter((c) => c.id !== card.id);
    this.discard.push(card);
    this.awaitingDrawPlay = null;
    this.lastDrawnCardId = null;
    this.logEvent(player.nickname + ' 打出 ' + cardText(card));
    this.unoWindow = null;

    // 出完手牌：本局结束
    if (player.hand.length === 0) {
      this.finishRound(player);
      return;
    }

    // 剩 1 张：开启 UNO 窗口
    if (player.hand.length === 1) {
      player.saidUno = false;
      this.unoWindow = { playerId: player.id, saidUno: false };
    } else {
      player.saidUno = false;
    }

    const n = this.players.length;
    const cur = this.currentTurn;
    const next = this.nextIndex(cur);

    switch (card.value) {
      case 'draw2':
        this.drawCards(next, 2);
        this.logEvent(this.players[next].nickname + ' 摸 2 张并跳过');
        this.currentTurn = this.nextIndex(next);
        break;
      case 'reverse':
        if (n === 2) {
          // 两人局：反转牌 = 跳过（自己继续出）
          this.logEvent('两人局反转牌视为跳过');
          this.currentTurn = cur;
        } else {
          this.direction = -this.direction;
          this.currentTurn = this.nextIndex(cur);
        }
        break;
      case 'skip':
        this.logEvent(this.players[next].nickname + ' 被跳过');
        this.currentTurn = this.nextIndex(next);
        break;
      case 'wild':
        this.currentColor = chosenColor;
        this.currentTurn = next;
        break;
      case 'wild4':
        this.currentColor = chosenColor;
        // 下家需选择：质疑 或 接受摸 4 张
        this.pendingChallenge = { targetId: player.id, challengerId: this.players[next].id, ...wild4Evidence };
        this.currentTurn = next;
        break;
      default:
        this.currentTurn = next;
        break;
    }

    this.currentColor = this.effectiveColor(this.topCard);
    this.setTurnDeadline();
  }

  // ==================== 摸牌 ====================

  draw(playerId) {
    if (this.phase !== 'playing') return { ok: false, error: '游戏未开始' };
    const player = this.getPlayer(playerId);
    if (!player || player.id !== this.currentPlayer?.id) return { ok: false, error: '还没轮到你' };
    if (this.unoWindow && this.unoWindow.playerId !== playerId) this.unoWindow = null;
    if (this.pendingColor) return { ok: false, error: '请先选择颜色' };
    if (this.pendingChallenge && this.pendingChallenge.challengerId === playerId) {
      return { ok: false, error: '请先选择质疑或接受惩罚' };
    }
    if (this.awaitingDrawPlay) return { ok: false, error: '请先处理刚摸到的牌' };

    const card = this.ensureDeck().pop();
    player.hand.push(card);
    player.saidUno = false;
    this.logEvent(player.nickname + ' 摸了一张牌');

    if (this.canPlayCard(card)) {
      // 可立即打出：等待玩家决定
      this.awaitingDrawPlay = playerId;
      this.lastDrawnCardId = card.id;
      return { ok: true, canPlayDrawn: true };
    }

    // 不能出，过
    this.advanceTurn();
    return { ok: true, canPlayDrawn: false };
  }

  /** 摸牌后选择不出，过 */
  pass(playerId) {
    if (this.awaitingDrawPlay !== playerId) return { ok: false, error: '无此操作' };
    if (this.unoWindow && this.unoWindow.playerId !== playerId) this.unoWindow = null;
    this.awaitingDrawPlay = null;
    this.lastDrawnCardId = null;
    this.advanceTurn();
    return { ok: true };
  }

  ensureDeck() {
    if (this.deck.length > 0) return this.deck;
    // 弃牌堆（留顶牌）洗回摸牌堆
    const top = this.discard.pop();
    this.deck = shuffle(this.discard);
    this.discard = [top];
    this.logEvent('摸牌堆耗尽，弃牌堆已洗回');
    return this.deck;
  }

  drawCards(playerIndex, count) {
    const player = this.players[playerIndex];
    if (player) player.saidUno = false;
    for (let i = 0; i < count; i++) {
      player.hand.push(this.ensureDeck().pop());
    }
  }

  // ==================== 回合推进 ====================

  advanceTurn() {
    this.currentTurn = this.nextIndex(this.currentTurn);
    this.currentColor = this.effectiveColor(this.topCard);
    this.setTurnDeadline();
  }

  // ==================== UNO ====================

  callUno(playerId) {
    const player = this.getPlayer(playerId);
    if (!player) return { ok: false, error: '玩家不存在' };
    if (!this.unoWindow || this.unoWindow.playerId !== playerId || player.hand.length !== 1) {
      return { ok: false, error: '只有刚打出倒数第二张牌的玩家才能喊 UNO' };
    }
    if (this.unoWindow.saidUno) return { ok: false, error: '你已经喊过 UNO' };
    player.saidUno = true;
    this.unoWindow.saidUno = true;
    this.logEvent(player.nickname + ' 喊了 UNO');
    return { ok: true };
  }

  catchUno(playerId, targetId) {
    if (this.phase !== 'playing') return { ok: false, error: '游戏未开始' };
    if (!this.unoWindow || this.unoWindow.playerId !== targetId) return { ok: false, error: '现在不能举报' };
    if (playerId === targetId) return { ok: false, error: '不能举报自己' };
    const reporter = this.getPlayer(playerId);
    const target = this.getPlayer(targetId);
    if (!reporter || !target) return { ok: false, error: '玩家不存在' };
    if (this.unoWindow.saidUno || target.saidUno) return { ok: false, error: '对方已喊 UNO' };
    if (target.hand.length !== 1) return { ok: false, error: '对方手牌不是 1 张' };

    this.drawCards(this.getPlayerIndex(targetId), 4);
    target.saidUno = false;
    this.logEvent(target.nickname + ' 漏喊 UNO，被 ' + reporter.nickname + ' 举报，罚摸 4 张');
    this.unoWindow = null;
    return { ok: true };
  }

  // ==================== 选色 ====================

  commitColor(playerId, color) {
    if (!COLORS.includes(color)) return { ok: false, error: '颜色无效' };
    this.currentColor = color;
    this.pendingColor = null;
    this.logEvent(this.getPlayer(playerId)?.nickname + ' 选择了 ' + COLOR_NAMES[color] + ' 色');
    return { ok: true };
  }

  /** 开局万能牌时，首位玩家选择起始颜色 */
  chooseColor(playerId, color) {
    if (this.pendingColor !== playerId) return { ok: false, error: '当前无需选色' };
    return this.commitColor(playerId, color);
  }

  // ==================== 质疑 ====================

  challenge(playerId) {
    if (!this.pendingChallenge) return { ok: false, error: '当前无可质疑的出牌' };
    const pendingChallenge = this.pendingChallenge;
    const { targetId, challengerId } = pendingChallenge;
    if (playerId !== challengerId) return { ok: false, error: '只有被 +4 打中的玩家才能质疑' };
    if (this.unoWindow && this.unoWindow.playerId !== playerId) this.unoWindow = null;

    const target = this.getPlayer(targetId);
    const challenger = this.getPlayer(challengerId);
    if (!target || !challenger) return { ok: false, error: '玩家不存在' };

    // 检查被质疑者手中是否有当前颜色的牌
    const guilty = pendingChallenge.guilty;
    const revealedHand = pendingChallenge.handAtPlay || target.hand.map((c) => ({ ...c }));
    this.pendingChallenge = null;

    if (guilty) {
      // 质疑成功：出牌者摸 4 张，质疑者正常出牌
      this.drawCards(this.getPlayerIndex(targetId), 4);
      this.logEvent(challenger.nickname + ' 质疑成功，' + target.nickname + ' 违规摸 4 张');
      this.currentTurn = this.getPlayerIndex(challengerId);
      this.currentColor = this.effectiveColor(this.topCard);
      this.setTurnDeadline();
      return { ok: true, guilty: true, reveal: { playerId: targetId, hand: revealedHand } };
    }

    // 质疑失败：质疑者摸 6 张并跳过
    this.drawCards(this.getPlayerIndex(challengerId), 6);
    this.logEvent(challenger.nickname + ' 质疑失败，摸 6 张');
    this.currentTurn = this.nextIndex(this.getPlayerIndex(challengerId));
    this.currentColor = this.effectiveColor(this.topCard);
    this.setTurnDeadline();
    return { ok: true, guilty: false, reveal: { playerId: targetId, hand: revealedHand } };
  }

  /** 被 +4 打中的玩家选择接受惩罚（不质疑） */
  acceptChallenge(playerId) {
    if (!this.pendingChallenge) return { ok: false, error: '当前无待处理惩罚' };
    if (playerId !== this.pendingChallenge.challengerId) return { ok: false, error: '不是你' };
    if (this.unoWindow && this.unoWindow.playerId !== playerId) this.unoWindow = null;
    this.pendingChallenge = null;
    const idx = this.getPlayerIndex(playerId);
    this.drawCards(idx, 4);
    this.logEvent(this.players[idx].nickname + ' 接受惩罚，摸 4 张并跳过');
    this.currentTurn = this.nextIndex(idx);
    this.currentColor = this.effectiveColor(this.topCard);
    this.setTurnDeadline();
    return { ok: true };
  }

  // ==================== 结算 ====================

  finishRound(player) {
    this.phase = 'ended';
    this.winner = { id: player.id, nickname: player.nickname };
    player.wins = (player.wins || 0) + 1;
    this.logEvent(player.nickname + ' 打完了手牌，本局获胜！');
    this.unoWindow = null;
    this.pendingColor = null;
    this.pendingChallenge = null;
    this.awaitingDrawPlay = null;
    this.turnDeadline = null;
  }

  /** 下一局 */
  nextRound() {
    this.start();
  }

  // ==================== 状态快照 ====================

  /** 玩家视角状态（服务器权威下发） */
  getStateFor(playerId) {
    const self = this.getPlayer(playerId);
    const state = {
      type: 'gameState',
      phase: this.phase,
      selfId: playerId,
      hand: self ? self.hand.map((c) => ({ ...c })) : [],
      players: this.players.map((p) => ({
        id: p.id,
        nickname: p.nickname,
        isHost: p.isHost,
        handCount: p.hand.length,
        saidUno: p.saidUno,
        connected: p.connected,
        isDealer: this.players[this.dealer]?.id === p.id,
        wins: p.wins || 0,
      })),
      topCard: this.topCard ? { ...this.topCard } : null,
      currentColor: this.currentColor,
      direction: this.direction,
      currentTurnId: this.currentPlayer?.id || null,
      deckCount: this.deck.length,
      turnDeadline: this.turnDeadline,
      pendingColor: this.pendingColor,
      pendingChallenge: !!this.pendingChallenge,
      pendingChallengeChallenger: this.pendingChallenge ? this.pendingChallenge.challengerId : null,
      unoWindow: this.unoWindow ? { playerId: this.unoWindow.playerId, saidUno: this.unoWindow.saidUno } : null,
      awaitingDrawPlay: this.awaitingDrawPlay === playerId,
      awaitingDrawCardId: this.awaitingDrawPlay === playerId ? this.lastDrawnCardId : null,
      playableCards: this.playableCards(playerId),
      log: this.log.slice(0, 20),
      winner: this.winner,
    };
    return state;
  }
}

function cardText(card) {
  if (card.value === 'wild' || card.value === 'wild4') return VALUE_NAMES[card.value];
  return (COLOR_NAMES[card.color] || card.color) + ' ' + (VALUE_NAMES[card.value] || card.value);
}

module.exports = {
  COLORS,
  COLOR_NAMES,
  VALUE_NAMES,
  MIN_PLAYERS,
  MAX_PLAYERS,
  buildDeck,
  shuffle,
  UnoGame,
  cardText,
};
