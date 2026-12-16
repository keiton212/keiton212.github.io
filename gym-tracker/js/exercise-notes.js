// 種目ごとのメモ。普段は小さい📝ボタンだけを出し（メモがある種目は色つき＋点）、
// 押すと入力シートが開く。入力のたびに自動保存。日ごとの反省メモ（notes.js）とは別物。
const ExerciseNotes = {
    target: null,

    buttonHTML(dayIndex, exerciseId, variantIndex) {
        const hasNote = !!storage.getExerciseNote(dayIndex, exerciseId, variantIndex);
        return `<button type="button" class="btn-exercise-note${hasNote ? ' has-note' : ''}" data-day="${dayIndex}" data-exercise-id="${exerciseId}" data-variant-index="${variantIndex}" aria-label="${this.label(hasNote)}">📝</button>`;
    },

    label(hasNote) {
        return hasNote ? '種目メモを見る（記入あり）' : '種目メモを書く';
    },

    // ボタンが指す種目を設定して、メモの有無を反映する（集中モードのように使い回すボタン用）
    setTarget(button, dayIndex, exerciseId, variantIndex) {
        button.dataset.day = dayIndex;
        button.dataset.exerciseId = exerciseId;
        button.dataset.variantIndex = variantIndex;
        this.paint(button);
    },

    paint(button) {
        const { day, exerciseId, variantIndex } = button.dataset;
        if (!exerciseId) return;
        const hasNote = !!storage.getExerciseNote(Number(day), exerciseId, Number(variantIndex));
        button.classList.toggle('has-note', hasNote);
        button.setAttribute('aria-label', this.label(hasNote));
    },

    open(button) {
        const dayIndex = Number(button.dataset.day);
        const exerciseId = button.dataset.exerciseId;
        const variantIndex = Number(button.dataset.variantIndex);
        const exercise = storage.getExercisesForDay(dayIndex).find(e => e.id === exerciseId);
        if (!exercise) return;

        this.target = { dayIndex, exerciseId, variantIndex };
        const name = [exercise.name, ...(exercise.alternatives || [])][variantIndex];
        document.getElementById('exerciseNoteTitle').textContent = `📝 ${name || '（種目名未入力）'}`;

        const textarea = document.getElementById('exerciseNoteText');
        textarea.value = storage.getExerciseNote(dayIndex, exerciseId, variantIndex);
        document.getElementById('exerciseNoteSheet').hidden = false;
        Notes.autoGrow(textarea);
        // iOSはタップの処理中に focus しないとキーボードが出ないので、ここで直接呼ぶ
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    },

    close() {
        document.getElementById('exerciseNoteText').blur();
        document.getElementById('exerciseNoteSheet').hidden = true;
        this.target = null;
        document.querySelectorAll('.btn-exercise-note').forEach(button => this.paint(button));
    },

    setup() {
        const overlay = document.getElementById('exerciseNoteSheet');
        const textarea = document.getElementById('exerciseNoteText');
        if (!overlay || !textarea) return;

        document.addEventListener('click', (e) => {
            const button = e.target.closest('.btn-exercise-note');
            if (button) this.open(button);
        });
        textarea.addEventListener('input', () => {
            if (!this.target) return;
            Notes.autoGrow(textarea);
            const { dayIndex, exerciseId, variantIndex } = this.target;
            storage.saveExerciseNote(dayIndex, exerciseId, variantIndex, textarea.value);
        });
        document.getElementById('exerciseNoteClose').addEventListener('click', () => this.close());
        // シートの外側をタップしても閉じる
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) this.close();
        });
    }
};

document.addEventListener('DOMContentLoaded', () => ExerciseNotes.setup());
