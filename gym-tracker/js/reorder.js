// 種目カードの長押しドラッグ並べ替え（iPhoneのホーム画面のアイコン移動のような操作）。
// SortableJS（js/vendor/Sortable.min.js）を使い、長押しで掴んだ瞬間に「カチッ」音と振動を出す。
// 掴んでいる間は全カードを種目名だけのコンパクト表示にして、長いリストでも移動しやすくする。

let iosHapticLabel = null;

// iOS Safari 18+ は switch 型チェックボックスの切り替えで触覚フィードバックが出るため、それを利用する
function iosSwitchHaptic() {
    if (!iosHapticLabel) {
        iosHapticLabel = document.createElement('label');
        iosHapticLabel.setAttribute('aria-hidden', 'true');
        iosHapticLabel.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none;';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.setAttribute('switch', '');
        input.tabIndex = -1;
        iosHapticLabel.appendChild(input);
        document.body.appendChild(iosHapticLabel);
    }
    iosHapticLabel.click();
}

function triggerHaptic() {
    // iOSアプリ版（@capacitor/haptics が入っている場合）は本物の触覚フィードバック
    const haptics = globalThis.Capacitor?.Plugins?.Haptics;
    if (haptics?.impact) {
        haptics.impact({ style: 'MEDIUM' }).catch(() => {});
        return;
    }
    if (typeof navigator.vibrate === 'function' && navigator.vibrate(15)) return;
    try {
        iosSwitchHaptic();
    } catch (e) {
        // 振動できない環境でも並べ替えは継続
    }
}

function playPickupClick() {
    primeAudio();
    if (!sharedAudioContext) return;
    try {
        const ctx = sharedAudioContext;
        const oscillator = ctx.createOscillator();
        const gainNode = ctx.createGain();
        oscillator.type = 'square';
        oscillator.frequency.setValueAtTime(1800, ctx.currentTime);
        oscillator.frequency.exponentialRampToValueAtTime(600, ctx.currentTime + 0.03);
        gainNode.gain.setValueAtTime(0.18, ctx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.04);
        oscillator.connect(gainNode);
        gainNode.connect(ctx.destination);
        oscillator.start(ctx.currentTime);
        oscillator.stop(ctx.currentTime + 0.05);
    } catch (e) {
        // 音が鳴らせなくても並べ替えは継続
    }
}

// 画面ごとにスクロールしている要素（.screen など）を探す。無ければページ全体
function scrollContainerOf(el) {
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
        const overflowY = getComputedStyle(node).overflowY;
        if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
    }
    return document.scrollingElement || document.documentElement;
}

// container 内の .exercise-record を長押しで並べ替え可能にする。
// onMove(fromIndex, toIndex) は並び順が変わったときだけ呼ばれる（描画のたびに最新の関数へ差し替え可能）
function enableLongPressReorder(container, onMove) {
    if (!container) return;
    container._reorderOnMove = onMove;
    if (container._sortable || typeof Sortable === 'undefined') return;

    container._sortable = Sortable.create(container, {
        draggable: '.exercise-record',
        delay: 300,
        delayOnTouchOnly: true,
        touchStartThreshold: 8,
        // 入力欄やボタンの操作とは衝突させない（それ以外の場所・≡ハンドルを長押しで掴む）
        filter: 'input, button, select, textarea, [contenteditable]',
        preventOnFilter: false,
        forceFallback: true,
        fallbackTolerance: 3,
        animation: 180,
        scroll: true,
        scrollSensitivity: 90,
        scrollSpeed: 14,
        bubbleScroll: true,
        ghostClass: 'reorder-ghost',
        chosenClass: 'reorder-chosen',
        dragClass: 'reorder-drag',
        fallbackClass: 'reorder-fallback',
        onChoose: (evt) => {
            playPickupClick();
            triggerHaptic();
            document.activeElement?.blur?.();
            // コンパクト表示に縮めても、掴んだカードが指の下に残るようにスクロールを補正する
            const before = evt.item.getBoundingClientRect().top;
            container.classList.add('is-reordering');
            const after = evt.item.getBoundingClientRect().top;
            scrollContainerOf(container).scrollTop += after - before;
        },
        onUnchoose: () => {
            container.classList.remove('is-reordering');
        },
        onEnd: (evt) => {
            container.classList.remove('is-reordering');
            const from = evt.oldDraggableIndex;
            const to = evt.newDraggableIndex;
            if (from === undefined || to === undefined || from === to) return;
            playPickupClick();
            const movedId = evt.item.dataset.exerciseId;
            container._reorderOnMove?.(from, to);
            // 描き直し後（コンパクト表示も解除済み）に、動かしたカードを画面内に戻す
            container.querySelector(`.exercise-record[data-exercise-id="${movedId}"]`)?.scrollIntoView({ block: 'center' });
        }
    });
}
