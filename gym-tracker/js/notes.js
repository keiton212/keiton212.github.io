// トレーニングメモ（反省・改善点）。
// - トレーニング画面・集中モード・終了時に書け、入力のたびに自動保存
// - ホーム画面には、今日と同じ部位の日（曜日グループ）の前回メモを表示
// - 火・水・土はベンチプレス専用欄があり、ホームにはベンチメモの直近3回を表示
// - 過去データ画面から期間を指定してまとめてテキストで取り出せる

// 同じ部位として扱う曜日の組（0=日〜6=土）。ここに無い曜日はその曜日だけで扱う
const MEMO_DAY_GROUPS = {
    1: [1, 5],
    5: [1, 5],
    2: [2, 6],
    6: [2, 6],
    3: [3]
};
// ベンチプレス専用欄がある曜日
const BENCH_MEMO_DAYS = [2, 3, 6];
const BENCH_MEMO_RECENT_COUNT = 3;

function escapeMemoHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

const Notes = {
    hasBenchField(dayIndex) {
        return BENCH_MEMO_DAYS.includes(Number(dayIndex));
    },

    dayGroup(dayIndex) {
        return MEMO_DAY_GROUPS[dayIndex] || [Number(dayIndex)];
    },

    dateLabel(dateStr, dayIndex, { withYear = false } = {}) {
        const [y, m, d] = dateStr.split('-').map(Number);
        const head = withYear ? `${y}/${m}/${d}` : `${m}/${d}`;
        return `${head}（${DAY_LABELS[dayIndex]}）`;
    },

    statusLabel(dayIndex) {
        return storage.getMenu()?.[dayIndex]?.status || '';
    },

    // ---- 入力欄 ----

    trainingTarget() {
        const dateStr = (typeof currentSessionDateStr === 'function' && currentSessionDateStr()) || toLocalDateStr();
        const dayIndex = globalThis.app?.currentDayIndex ?? new Date().getDay();
        return { dateStr, dayIndex };
    },

    fieldsHTML(dayIndex, note) {
        const mainLabel = this.hasBenchField(dayIndex) ? 'その他' : '';
        const bench = this.hasBenchField(dayIndex)
            ? `<label class="memo-field">
                    <span class="memo-field-label">ベンチプレス</span>
                    <textarea class="memo-textarea" data-field="bench" rows="3" placeholder="ベンチプレスの反省・改善点">${escapeMemoHtml(note?.bench)}</textarea>
               </label>`
            : '';
        return `
            ${bench}
            <label class="memo-field">
                ${mainLabel ? `<span class="memo-field-label">${mainLabel}</span>` : ''}
                <textarea class="memo-textarea" data-field="main" rows="3" placeholder="反省・改善点、気づいたこと">${escapeMemoHtml(note?.main)}</textarea>
            </label>
        `;
    },

    renderFields(container, { dateStr, dayIndex }) {
        if (!container) return;
        container.innerHTML = this.fieldsHTML(dayIndex, storage.getNote(dateStr, dayIndex));
        container.querySelectorAll('.memo-textarea').forEach(textarea => {
            this.autoGrow(textarea);
            textarea.addEventListener('input', () => {
                this.autoGrow(textarea);
                storage.saveNote(dateStr, dayIndex, { [textarea.dataset.field]: textarea.value });
            });
        });
    },

    autoGrow(textarea) {
        textarea.style.height = 'auto';
        textarea.style.height = `${Math.max(textarea.scrollHeight, 72)}px`;
    },

    renderTrainingFields() {
        this.renderFields(document.getElementById('trainingMemoFields'), this.trainingTarget());
    },

    // 集中モード中・トレーニング終了時に使うシート。summaryHTML があれば記録のまとめも上に出す
    openSheet({ title = 'メモ', summaryHTML = '', onClose } = {}) {
        const overlay = document.getElementById('memoSheet');
        if (!overlay) return;
        const target = this.trainingTarget();
        document.getElementById('memoSheetTitle').textContent = title;
        const summaryEl = document.getElementById('memoSheetSummary');
        summaryEl.innerHTML = summaryHTML;
        summaryEl.hidden = !summaryHTML;
        this.renderFields(document.getElementById('memoSheetFields'), target);
        overlay.hidden = false;

        const closeBtn = document.getElementById('memoSheetClose');
        closeBtn.onclick = () => {
            overlay.hidden = true;
            this.renderTrainingFields();
            onClose?.();
        };
        setTimeout(() => overlay.querySelector('.memo-textarea')?.focus(), 50);
    },

    // ---- ホーム画面 ----

    homeEntries(today = new Date()) {
        const todayStr = toLocalDateStr(today);
        const dayIndex = today.getDay();
        const past = storage.listNotes().filter(n => n.dateStr < todayStr);

        const main = this.dayGroup(dayIndex)
            .map(d => past.find(n => n.dayIndex === d && n.main.trim()))
            .filter(Boolean)
            .sort((a, b) => b.dateStr.localeCompare(a.dateStr));

        const bench = this.hasBenchField(dayIndex)
            ? past.filter(n => this.hasBenchField(n.dayIndex) && n.bench.trim()).slice(0, BENCH_MEMO_RECENT_COUNT)
            : [];

        return { main, bench, dayIndex };
    },

    renderHomeCard() {
        const el = document.getElementById('memoCard');
        if (!el) return;
        const { main, bench, dayIndex } = this.homeEntries();
        if (main.length === 0 && bench.length === 0) {
            el.hidden = true;
            el.innerHTML = '';
            return;
        }

        const item = (n, text) => `
            <div class="memo-card-item">
                <div class="memo-card-date">${this.dateLabel(n.dateStr, n.dayIndex)}</div>
                <div class="memo-card-text">${escapeMemoHtml(text)}</div>
            </div>
        `;
        const section = (label, entries, field) => entries.length
            ? `<div class="memo-card-section">
                    ${label ? `<div class="memo-card-label">${label}</div>` : ''}
                    ${entries.map(n => item(n, n[field])).join('')}
               </div>`
            : '';

        const status = this.statusLabel(dayIndex);
        el.innerHTML = `
            <div class="memo-card-title">📝 前回のメモ${status ? `（${escapeMemoHtml(status)}）` : ''}</div>
            <div class="memo-card-body">
                ${section(bench.length ? 'その他' : '', main, 'main')}
                ${section('ベンチプレス（直近3回）', bench, 'bench')}
            </div>
        `;
        el.hidden = false;
    },

    // ---- まとめて取得 ----

    buildExportText(days) {
        const todayStr = toLocalDateStr();
        let fromStr = '';
        if (days !== 'all') {
            const from = new Date();
            from.setDate(from.getDate() - (Number(days) - 1));
            fromStr = toLocalDateStr(from);
        }
        const notes = storage.listNotes()
            .filter(n => n.dateStr <= todayStr && n.dateStr >= fromStr)
            .reverse();

        return notes.map(n => {
            const status = this.statusLabel(n.dayIndex);
            const lines = [`■ ${this.dateLabel(n.dateStr, n.dayIndex, { withYear: true })}${status ? ` ${status}` : ''}`];
            const bench = n.bench.trim();
            const main = n.main.trim();
            if (bench) lines.push(`【ベンチプレス】${bench}`);
            if (main) lines.push(bench || this.hasBenchField(n.dayIndex) ? `【その他】${main}` : main);
            return lines.join('\n');
        }).join('\n\n');
    },

    setupExport() {
        const result = document.getElementById('memoExportResult');
        const textEl = document.getElementById('memoExportText');
        if (!result || !textEl) return;

        document.querySelectorAll('.memo-export-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.memo-export-btn').forEach(b => b.classList.toggle('active', b === btn));
                const text = this.buildExportText(btn.dataset.days);
                textEl.value = text || 'この期間のメモはありません';
                result.hidden = false;
            });
        });

        document.getElementById('memoExportCopy')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            try {
                await navigator.clipboard.writeText(textEl.value);
            } catch (err) {
                textEl.select();
                document.execCommand('copy');
            }
            btn.textContent = 'コピーしました';
            setTimeout(() => { btn.textContent = 'コピー'; }, 1500);
        });

        const shareBtn = document.getElementById('memoExportShare');
        if (shareBtn) {
            shareBtn.hidden = typeof navigator.share !== 'function';
            shareBtn.addEventListener('click', () => {
                navigator.share({ title: 'トレーニングメモ', text: textEl.value }).catch(() => {});
            });
        }
    },

    resetExport() {
        const result = document.getElementById('memoExportResult');
        if (result) result.hidden = true;
        document.querySelectorAll('.memo-export-btn').forEach(b => b.classList.remove('active'));
    }
};

document.addEventListener('DOMContentLoaded', () => Notes.setupExport());
