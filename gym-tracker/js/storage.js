const STORAGE_KEYS = {
    MENU: 'gym_menu',
    RECORDS: 'gym_records',
    TIMER_SETTINGS: 'gym_timer_settings',
    LAST_EXPORT_AT: 'gym_last_export_at'
    ,DRAFTS: 'gym_training_drafts', FOCUS_PROGRESS: 'gym_focus_progress'
    ,TRAINING_START_DATE: 'gym_training_start_date'
    ,INITIALIZED: 'gym_storage_initialized'
    ,DRAFT_DATES: 'gym_training_draft_dates'
    ,PERSONAL_BESTS: 'gym_personal_bests'
    ,NOTES: 'gym_notes'
    ,EXERCISE_NOTES: 'gym_exercise_notes'
    ,SHARED_NAMES: 'gym_shared_exercise_names'
};

function newExerciseNoteKey(exerciseId) {
    return `${exerciseId}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// 端末のローカル日付で YYYY-MM-DD を作る（UTCの toISOString だと日本時間の早朝に日付がずれる）
function toLocalDateStr(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function countFilledSets(record) {
    const sets = record?.sets || [];
    let filled = 0;
    sets.forEach(entry => {
        if (entry == null || entry === '') return;
        if (typeof entry === 'object') {
            if ((entry.reps ?? '') !== '' || (entry.weight ?? '') !== '') filled += 1;
        } else {
            filled += 1;
        }
    });
    return filled;
}

// 新メニュー名 ← 旧名・表記ゆれ（記録検索・引き継ぎ用）
const EXERCISE_NAME_ALIASES = {
    'チェストサポートロー': ['チェストサポートロウ'],
    'ラットプルダウン': ['ラットプルダウン ミドルパラレル'],
    'ケーブルロー': ['プーリーロー'],
    'サイドレイズ': ['ダンベルサイドレイズ'],
    'マシンショルダープレス': [
        'ショルダープレスマシン（ハンマーストレングス）',
        'ショルダープレスマシン(ハンマーストレングス)',
        'ショルダープレスマシン'
    ],
    'リアデルトフライ': ['リアマシン'],
    'ライイングエクステンション': ['ライイングトライセプスエクステンション'],
    '懸垂': ['加重懸垂'],
    'オーバーヘッドエクステンション': [],
    'マシンサイドレイズ': ['マシンサイド']
};

// 曜日をまたいで「同じ種目」として最高記録・前回の記録を共有する種目。
// それ以外は、同じ名前でも曜日が違えば別種目として扱う（例：火曜は重いベンチ、水曜は軽いベンチ）。
const SHARED_ACROSS_DAYS_NAMES = ['サイドレイズ', 'マシンサイドレイズ', 'ダンベルサイドレイズ', 'マシンサイド'];

function getRenamedSharedNames() {
    try {
        const names = JSON.parse(localStorage.getItem(STORAGE_KEYS.SHARED_NAMES) || '[]');
        return Array.isArray(names) ? names : [];
    } catch (e) {
        return [];
    }
}

function isSharedAcrossDays(exerciseName) {
    if (!exerciseName) return false;
    if (SHARED_ACROSS_DAYS_NAMES.includes(exerciseName)) return true;
    // 全曜日共通の種目を改名した場合は、新しい名前が下の規則に当てはまらなくても共通のままにする
    if (getRenamedSharedNames().includes(exerciseName)) return true;
    // 上腕二頭筋・三頭筋の種目（脚のレッグカール／レッグエクステンションは除く）
    if (/レッグ/.test(exerciseName)) return false;
    return /カール|エクステンション|プレスダウン|プッシュダウン|キックバック|トライセプス|フレンチプレス|スカルクラッシャー/.test(exerciseName);
}

// 最高記録の保存キー。曜日ごとに分ける種目は「種目名@曜日番号」
function personalBestKey(exerciseName, dayIndex) {
    if (isSharedAcrossDays(exerciseName) || dayIndex === undefined || dayIndex === null) return exerciseName;
    return `${exerciseName}@${dayIndex}`;
}

// 記録を探すときに絞り込む曜日（共通種目なら null＝全曜日）
function historyDayFilter(exerciseName, dayIndex) {
    if (isSharedAcrossDays(exerciseName) || dayIndex === undefined || dayIndex === null) return null;
    return Number(dayIndex);
}

function exerciseLookupNames(exerciseName) {
    const aliases = EXERCISE_NAME_ALIASES[exerciseName] || [];
    return [exerciseName, ...aliases];
}

function parseRecordSetReps(entry) {
    if (entry == null || entry === '') return null;
    if (typeof entry === 'object') {
        if (entry.reps === undefined || entry.reps === '') return null;
        const n = parseInt(entry.reps, 10);
        return Number.isNaN(n) ? null : n;
    }
    const n = parseInt(entry, 10);
    return Number.isNaN(n) ? null : n;
}

function parseRecordSetWeight(entry) {
    if (entry && typeof entry === 'object' && entry.weight !== undefined && entry.weight !== '') {
        const n = parseFloat(entry.weight);
        return Number.isNaN(n) ? null : n;
    }
    return null;
}

function parseSharedWeight(record) {
    if (!record || record.weight === undefined || record.weight === '') return null;
    const n = parseFloat(record.weight);
    return Number.isNaN(n) ? null : n;
}

// 1種目分の記録を「セットごとの {weight, reps}（数値 or null）」の配列に正規化する。
// 共通重量の記録は、各セットの重量として共通重量を使う。
function recordSetPairs(record) {
    if (!record) return [];
    const shared = parseSharedWeight(record);
    return (record.sets || []).map(entry => {
        const reps = parseRecordSetReps(entry);
        const own = parseRecordSetWeight(entry);
        return { weight: own != null ? own : shared, reps };
    });
}

// 最高記録の比較：重量が重い方を優先し、同じ重量なら回数が多い方を上とする（80kg×5 > 75kg×10）。
// 回数の無いセットは記録として扱わない。
function isBetterSet(candidate, current) {
    if (!candidate || candidate.reps == null || candidate.reps <= 0) return false;
    if (!current || current.reps == null || current.reps <= 0) return true;
    const cw = candidate.weight ?? 0;
    const bw = current.weight ?? 0;
    if (cw !== bw) return cw > bw;
    return candidate.reps > current.reps;
}

// 最高記録より軽い重量でも、回数がこの数以上多い記録は「もう1つの最高記録」として併記する
const ALT_BEST_REPS_GAP = 4;

function formatSetPair(pair) {
    if (!pair || pair.reps == null) return '';
    return pair.weight != null ? `${pair.weight}kg×${pair.reps}` : `${pair.reps}回`;
}

// 開発者本人の実際のトレーニング開始日（このデバイスに既存メニューがある＝本人の端末の場合の初期値として使う）
const DEVELOPER_TRAINING_START_DATE = '2025-08-11';

const DEFAULT_TIMER_SETTINGS = {
    0: 70,
    1: 70,
    2: 70,
    3: 70,
    4: 70,
    5: 70,
    6: 70
};

// 初回アクセス時（localStorageが空の状態）の初期メニュー。
// 他人に配布用リンクを渡したときに自分の個人的なメニュー・重量が渡らないよう、空の状態にしてある。
const SEED_MENU = {
    0: { label: '日曜日', status: '', exercises: [] },
    1: { label: '月曜日', status: '', exercises: [] },
    2: { label: '火曜日', status: '', exercises: [] },
    3: { label: '水曜日', status: '', exercises: [] },
    4: { label: '木曜日', status: '', exercises: [] },
    5: { label: '金曜日', status: '', exercises: [] },
    6: { label: '土曜日', status: '', exercises: [] }
};

class Storage {
    constructor() {
        this.initializeStorage();
    }

    readJson(key, fallback) {
        const raw = localStorage.getItem(key);
        if (raw === null) return fallback;
        try {
            return JSON.parse(raw);
        } catch (e) {
            this.needsRecoveryOnBoot = true;
            return fallback;
        }
    }

    notifyChanged() {
        if (typeof Backup !== 'undefined') Backup.scheduleSnapshot();
    }

    initializeStorage() {
        const recordsWereMissing = localStorage.getItem(STORAGE_KEYS.RECORDS) === null;
        const wasInitialized = localStorage.getItem(STORAGE_KEYS.INITIALIZED) === '1';
        this.wasEmptyOnBoot = recordsWereMissing;
        this.needsRecoveryOnBoot = false;
        if (recordsWereMissing && wasInitialized) this.needsRecoveryOnBoot = true;

        const existingMenu = localStorage.getItem(STORAGE_KEYS.MENU);
        const menuData = this.readJson(STORAGE_KEYS.MENU, null);

        let hasMenu = false;
        if (menuData) {
            for (let i = 0; i < 7; i++) {
                if (menuData[i]?.exercises?.length > 0) {
                    hasMenu = true;
                    break;
                }
            }
        }

        if (!hasMenu) {
            localStorage.setItem(STORAGE_KEYS.MENU, JSON.stringify(SEED_MENU));
        }

        const records = this.readJson(STORAGE_KEYS.RECORDS, null);
        if (!records || typeof records !== 'object' || Array.isArray(records)) {
            if (localStorage.getItem(STORAGE_KEYS.RECORDS) !== null) this.needsRecoveryOnBoot = true;
            localStorage.setItem(STORAGE_KEYS.RECORDS, JSON.stringify({}));
        }
        const timerSettings = this.readJson(STORAGE_KEYS.TIMER_SETTINGS, null);
        if (!timerSettings || typeof timerSettings !== 'object' || Array.isArray(timerSettings)) {
            localStorage.setItem(STORAGE_KEYS.TIMER_SETTINGS, JSON.stringify(DEFAULT_TIMER_SETTINGS));
        }

        // トレーニング開始日：既にメニューがある（＝本人の端末）なら本人の実際の開始日を、
        // 真っさらな新規インストール（他人に配布したリンクなど）なら「今日」を開始日にする
        if (!localStorage.getItem(STORAGE_KEYS.TRAINING_START_DATE)) {
            const startDate = hasMenu ? DEVELOPER_TRAINING_START_DATE : toLocalDateStr();
            localStorage.setItem(STORAGE_KEYS.TRAINING_START_DATE, startDate);
        }
        localStorage.setItem(STORAGE_KEYS.INITIALIZED, '1');
    }

    getTrainingStartDate() {
        return localStorage.getItem(STORAGE_KEYS.TRAINING_START_DATE) || DEVELOPER_TRAINING_START_DATE;
    }

    // メニュー関連
    getMenu() {
        return this.readJson(STORAGE_KEYS.MENU, SEED_MENU) || SEED_MENU;
    }

    setMenu(menu) {
        localStorage.setItem(STORAGE_KEYS.MENU, JSON.stringify(menu));
        this.notifyChanged();
        // 並び替え直後に端末を閉じると debounce 前の古いスナップショットが残ることがあるため、メニュー変更は即時退避する
        if (typeof Backup !== 'undefined' && Backup.createLocalSnapshot) {
            clearTimeout(Backup.snapshotTimer);
            void Backup.createLocalSnapshot('menu-change');
        }
    }

    getExercisesForDay(dayIndex) {
        const menu = this.getMenu();
        return menu[dayIndex]?.exercises || [];
    }

    addExerciseToDay(dayIndex, exercise) {
        const menu = this.getMenu();
        if (!menu[dayIndex].exercises) {
            menu[dayIndex].exercises = [];
        }
        const id = Date.now().toString();
        menu[dayIndex].exercises.push({
            id,
            name: '',
            weight: '',
            sets: '3',
            repsRange: '',
            restMinutes: 2,
            perSetWeight: false,
            weightStep: 2.5,
            ...exercise
        });
        this.setMenu(menu);
        return id;
    }

    updateExercise(dayIndex, exerciseId, updates) {
        const menu = this.getMenu();
        const exercise = menu[dayIndex].exercises.find(e => e.id === exerciseId);
        if (exercise) {
            Object.assign(exercise, updates);
            this.setMenu(menu);
        }
    }

    // メニュー枠内の種目（メイン/代替）ごとに重量を保存する。
    // 代替種目はメインと weight を共有せず、altWeights に種目名キーで持つ。
    updateExerciseVariantWeight(dayIndex, exerciseId, variantName, weight) {
        const menu = this.getMenu();
        const exercise = menu[dayIndex]?.exercises?.find(e => e.id === exerciseId);
        if (!exercise) return;

        const isAlternative = Array.isArray(exercise.alternatives) && exercise.alternatives.includes(variantName);
        if (isAlternative) {
            exercise.altWeights = (exercise.altWeights && typeof exercise.altWeights === 'object') ? exercise.altWeights : {};
            exercise.altWeights[variantName] = weight;
        } else {
            exercise.weight = weight;
        }
        this.setMenu(menu);
    }

    addAlternativeToExercise(dayIndex, exerciseId, name) {
        const menu = this.getMenu();
        const exercise = menu[dayIndex]?.exercises?.find(e => e.id === exerciseId);
        if (!exercise || !name) return;
        exercise.alternatives = Array.isArray(exercise.alternatives) ? exercise.alternatives : [];
        if (name !== exercise.name && !exercise.alternatives.includes(name)) {
            exercise.alternatives.push(name);
            this.setMenu(menu);
        }
    }

    // 種目名の変更。記録は種目名で引くので、記録側の名前も一緒に付け替える。
    // altIndex が null ならメイン種目、数値ならその番号の代替種目。
    // askCarry(info) が false なら「別の種目への入れ替え」とみなし、この枠の名前だけを変えて記録は動かさない。
    // 曜日ごとに分ける種目はこの曜日の記録だけ、全曜日共通の種目は全曜日の記録とメニューを付け替える。
    // 戻り値: 変更しなければ null、変更したら { carried, sourceNames, days }
    renameExercise(dayIndex, exerciseId, altIndex, newName, askCarry) {
        const menu = this.getMenu();
        const exercise = menu[dayIndex]?.exercises?.find(e => e.id === exerciseId);
        if (!exercise) return null;
        const isAlt = altIndex !== null;
        const oldName = isAlt ? exercise.alternatives?.[altIndex] : exercise.name;
        if (oldName === undefined || oldName === newName || (isAlt && !newName)) return null;

        const renameSlot = (target, index) => {
            if (index === null) {
                target.name = newName;
                return;
            }
            target.alternatives[index] = newName;
            if (target.altWeights && Object.hasOwn(target.altWeights, oldName)) {
                target.altWeights[newName] = target.altWeights[oldName];
                delete target.altWeights[oldName];
            }
        };
        const renameThisSlotOnly = () => {
            renameSlot(exercise, altIndex);
            this.setMenu(menu);
            return { carried: false, sourceNames: [], days: [] };
        };

        const allDays = [0, 1, 2, 3, 4, 5, 6];
        const day = Number(dayIndex);
        const namesOnDay = d => (menu[d]?.exercises || []).flatMap(e => [e.name, ...(e.alternatives || [])]);
        // 同じ曜日の別の枠が旧名を使い続けるなら、記録はそちらのもの
        if (!oldName || namesOnDay(day).filter(n => n === oldName).length > 1) return renameThisSlotOnly();

        const oldShared = isSharedAcrossDays(oldName);
        const newAlreadyShared = isSharedAcrossDays(newName);
        const newShared = oldShared || newAlreadyShared;
        const days = oldShared ? allDays : [day];
        const usedNames = new Set(days.flatMap(namesOnDay));
        const sourceNames = [oldName, ...exerciseLookupNames(oldName).slice(1).filter(n => !usedNames.has(n))]
            .filter(n => n !== newName);
        const targetNames = exerciseLookupNames(newName).filter(n => !sourceNames.includes(n));

        const records = this.getRecords();
        const bests = this.getPersonalBests();
        const hasRecords = (names, onDays) => Object.values(records).some(dayEntries =>
            onDays.some(d => names.some(n => countFilledSets(dayEntries[d]?.[n]) > 0)));
        const sourceKeys = oldShared ? [oldName] : [`${oldName}@${day}`];
        const hasSource = hasRecords(sourceNames, days) || sourceKeys.some(k => bests[k]);

        if (!newName) return hasSource ? null : renameThisSlotOnly();
        if (!hasSource) {
            this.renameDraftEntries(sourceNames, newName, days);
            return renameThisSlotOnly();
        }

        let targetKeys = [`${newName}@${day}`];
        if (newShared) targetKeys = [newName, ...(newAlreadyShared ? [] : allDays.map(d => `${newName}@${d}`))];
        const hasTarget = hasRecords(targetNames, newShared ? allDays : days) || targetKeys.some(k => bests[k]);
        const conflicts = Object.values(records).reduce((sum, dayEntries) => sum + days.filter(d =>
            dayEntries[d]?.[newName] && sourceNames.some(n => dayEntries[d][n])).length, 0);
        const otherDays = allDays.filter(d => d !== day && namesOnDay(d).includes(oldName));

        if (!askCarry({ oldName, newName, shared: oldShared, otherDays, hasTarget, conflicts })) return renameThisSlotOnly();

        // 書き換える前の状態を端末内バックアップに残す
        if (typeof Backup !== 'undefined' && Backup.createLocalSnapshot) void Backup.createLocalSnapshot('before-rename');

        // 最高記録は記録を動かす前に計算する
        this.renamePersonalBest(
            sourceKeys.map(key => ({ key, name: oldName })),
            targetKeys.map(key => ({ key, name: newName })),
            newShared ? newName : `${newName}@${day}`,
            hasTarget
        );

        Object.values(records).forEach(dayEntries => {
            days.forEach(d => {
                const entries = dayEntries[d];
                // 同じ日に両方の記録がある場合は上書きせず、旧名の記録をそのまま残す
                if (!entries || entries[newName] !== undefined) return;
                const found = sourceNames.find(n => entries[n] !== undefined);
                if (!found) return;
                dayEntries[d] = Object.fromEntries(Object.entries(entries).map(([n, data]) => [n === found ? newName : n, data]));
            });
        });
        localStorage.setItem(STORAGE_KEYS.RECORDS, JSON.stringify(records));
        this.renameDraftEntries(sourceNames, newName, days);
        if (newShared && !newAlreadyShared) {
            localStorage.setItem(STORAGE_KEYS.SHARED_NAMES, JSON.stringify([...getRenamedSharedNames(), newName]));
        }

        renameSlot(exercise, altIndex);
        if (oldShared) {
            allDays.forEach(d => (menu[d]?.exercises || []).forEach(other => {
                if (other.name === oldName) renameSlot(other, null);
                const i = (other.alternatives || []).indexOf(oldName);
                if (i >= 0) renameSlot(other, i);
            }));
        }
        this.setMenu(menu);
        return { carried: true, sourceNames, days };
    }

    renameDraftEntries(sourceNames, newName, days) {
        const drafts = this.readJson(STORAGE_KEYS.DRAFTS, {});
        const isBlank = entry => !entry || (!entry.weight && countFilledSets(entry) === 0);
        let changed = false;
        days.forEach(d => {
            const draft = drafts[d];
            const found = draft && sourceNames.find(n => draft[n] !== undefined);
            if (!found || !isBlank(draft[newName])) return;
            draft[newName] = draft[found];
            delete draft[found];
            changed = true;
        });
        if (changed) localStorage.setItem(STORAGE_KEYS.DRAFTS, JSON.stringify(drafts));
    }

    // 改名に合わせて最高記録の基準値を付け替える。
    // 変更先にも記録がある場合は、両方の「これまでの最高」が下がらないようにまとめる。
    renamePersonalBest(sources, targets, targetKey, hasTarget) {
        const all = this.getPersonalBests();
        const parts = [...sources, ...targets].map(({ key, name }) => ({ key, name, base: all[key] }));
        const bases = parts.filter(p => p.base);
        if (bases.length === 0) return;

        let merged = bases[0].base;
        if (hasTarget) {
            // まとめた後は since 以前の記録を見なくなるので、それまでの最高は基準値に含めておく
            const since = bases.map(p => p.base.since || '').sort().pop();
            const best = [];
            const consider = (pairs) => pairs.forEach((pair, i) => {
                if (isBetterSet(pair, best[i])) best[i] = { weight: pair.weight ?? null, reps: pair.reps };
            });
            parts.forEach(({ key, name, base }) => {
                consider(base?.sets || []);
                const onlyDay = key.includes('@') ? Number(key.slice(key.lastIndexOf('@') + 1)) : null;
                this.getExerciseHistory(name, null, onlyDay)
                    .filter(h => h.date <= since && (!base || h.date > (base.since || '')))
                    .forEach(h => consider(recordSetPairs(h.data)));
            });
            const manual = bases.some(p => p.base.manual);
            merged = { sets: Array.from(best, p => p || { weight: null, reps: null }), since, ...(manual && { manual: true }) };
        }

        parts.forEach(p => delete all[p.key]);
        all[targetKey] = merged;
        localStorage.setItem(STORAGE_KEYS.PERSONAL_BESTS, JSON.stringify(all));
    }

    // メニュー枠内の1種目（メインまたは代替）を削除する。
    // メインを消す場合は先頭の代替をメインに繰り上げ、代替が無ければ枠ごと削除する。
    // 該当種目の下書き（セット記録）も一緒に消す。
    removeExerciseVariant(dayIndex, exerciseId, variantName) {
        const menu = this.getMenu();
        const exercises = menu[dayIndex]?.exercises;
        const exercise = exercises?.find(e => e.id === exerciseId);
        if (!exercise) return;
        const alts = Array.isArray(exercise.alternatives) ? exercise.alternatives : [];
        const altIdx = alts.indexOf(variantName);
        if (altIdx >= 0) {
            alts.splice(altIdx, 1);
            exercise.altNoteKeys?.splice(altIdx, 1);
            exercise.alternatives = alts;
            if (exercise.altWeights) delete exercise.altWeights[variantName];
        } else if (alts.length) {
            const next = alts.shift();
            exercise.name = next;
            // 繰り上げた代替種目は自分のメモを引き継ぐ（消したメインのメモは引き継がない）
            exercise.noteKey = exercise.altNoteKeys?.shift() || newExerciseNoteKey(exercise.id);
            exercise.alternatives = alts;
            if (exercise.altWeights && Object.prototype.hasOwnProperty.call(exercise.altWeights, next)) {
                exercise.weight = exercise.altWeights[next];
                delete exercise.altWeights[next];
            }
        } else {
            menu[dayIndex].exercises = exercises.filter(e => e.id !== exerciseId);
        }
        this.setMenu(menu);

        const drafts = this.readJson(STORAGE_KEYS.DRAFTS, {});
        if (drafts[dayIndex] && Object.hasOwn(drafts[dayIndex], variantName)) {
            delete drafts[dayIndex][variantName];
            localStorage.setItem(STORAGE_KEYS.DRAFTS, JSON.stringify(drafts));
        }
    }

    deleteExercise(dayIndex, exerciseId) {
        const menu = this.getMenu();
        menu[dayIndex].exercises = menu[dayIndex].exercises.filter(e => e.id !== exerciseId);
        this.setMenu(menu);
    }

    reorderExercise(dayIndex, exerciseId, direction) {
        const menu = this.getMenu();
        const exercises = menu[dayIndex].exercises;
        const index = exercises.findIndex(e => e.id === exerciseId);
        if (index === -1) return;

        const newIndex = index + direction;
        if (newIndex < 0 || newIndex >= exercises.length) return;

        [exercises[index], exercises[newIndex]] = [exercises[newIndex], exercises[index]];
        this.setMenu(menu);
    }

    // 長押しドラッグでの並べ替え用（fromIndex の種目を toIndex の位置へ移す）
    moveExercise(dayIndex, fromIndex, toIndex) {
        const menu = this.getMenu();
        const exercises = menu[dayIndex]?.exercises;
        if (!exercises || fromIndex === toIndex) return;
        if (fromIndex < 0 || fromIndex >= exercises.length || toIndex < 0 || toIndex >= exercises.length) return;

        const [moved] = exercises.splice(fromIndex, 1);
        exercises.splice(toIndex, 0, moved);
        this.setMenu(menu);
    }

    // トレーニングメモ（日付・曜日ごと。main=その他、bench=ベンチプレス専用）
    getNotes() {
        return this.readJson(STORAGE_KEYS.NOTES, {}) || {};
    }

    getNote(dateStr, dayIndex) {
        return this.getNotes()[dateStr]?.[dayIndex] || null;
    }

    saveNote(dateStr, dayIndex, fields) {
        const notes = this.getNotes();
        const current = notes[dateStr]?.[dayIndex] || {};
        const next = { ...current, ...fields };
        const isEmpty = !(next.main || '').trim() && !(next.bench || '').trim();

        if (isEmpty) {
            if (!notes[dateStr]) return;
            delete notes[dateStr][dayIndex];
            if (Object.keys(notes[dateStr]).length === 0) delete notes[dateStr];
        } else {
            notes[dateStr] ||= {};
            notes[dateStr][dayIndex] = { ...next, updatedAt: Date.now() };
        }
        localStorage.setItem(STORAGE_KEYS.NOTES, JSON.stringify(notes));
        this.notifyChanged();
    }

    // メモを新しい順に平らに並べる（[{ dateStr, dayIndex, main, bench }]）
    listNotes() {
        const notes = this.getNotes();
        const list = [];
        Object.entries(notes).forEach(([dateStr, byDay]) => {
            Object.entries(byDay || {}).forEach(([dayIndex, note]) => {
                list.push({ dateStr, dayIndex: Number(dayIndex), main: note?.main || '', bench: note?.bench || '' });
            });
        });
        return list.sort((a, b) => b.dateStr.localeCompare(a.dateStr) || b.dayIndex - a.dayIndex);
    }

    // 種目ごとのメモ。種目名ではなくメモ用キーで持つので、名前を変えても残る。
    // メイン（variantIndex 0）＝ noteKey（無ければ種目ID）、代替種目 ＝ altNoteKeys（alternatives と同じ並び）
    getExerciseNotes() {
        return this.readJson(STORAGE_KEYS.EXERCISE_NOTES, {}) || {};
    }

    getExerciseNoteKey(exercise, variantIndex) {
        if (variantIndex === 0) return exercise.noteKey || exercise.id;
        return exercise.altNoteKeys?.[variantIndex - 1] || null;
    }

    getExerciseNote(dayIndex, exerciseId, variantIndex) {
        const exercise = this.getExercisesForDay(dayIndex).find(e => e.id === exerciseId);
        const key = exercise && this.getExerciseNoteKey(exercise, variantIndex);
        return (key && this.getExerciseNotes()[key]?.text) || '';
    }

    saveExerciseNote(dayIndex, exerciseId, variantIndex, text) {
        const menu = this.getMenu();
        const exercise = menu[dayIndex]?.exercises?.find(e => e.id === exerciseId);
        if (!exercise) return;

        let key = this.getExerciseNoteKey(exercise, variantIndex);
        if (!key) {
            if (!text.trim()) return;
            key = newExerciseNoteKey(exerciseId);
            exercise.altNoteKeys = exercise.altNoteKeys || [];
            exercise.altNoteKeys[variantIndex - 1] = key;
            this.setMenu(menu);
        }

        const notes = this.getExerciseNotes();
        if (text.trim()) notes[key] = { text, updatedAt: Date.now() };
        else delete notes[key];
        localStorage.setItem(STORAGE_KEYS.EXERCISE_NOTES, JSON.stringify(notes));
        this.notifyChanged();
    }

    // 記録関連
    getRecords() {
        return this.readJson(STORAGE_KEYS.RECORDS, {}) || {};
    }

    saveRecord(date, dayIndex, exerciseRecords) {
        const records = this.getRecords();
        const dateStr = toLocalDateStr(date);

        if (!records[dateStr]) {
            records[dateStr] = {};
        }

        records[dateStr][dayIndex] = exerciseRecords;
        localStorage.setItem(STORAGE_KEYS.RECORDS, JSON.stringify(records));
        this.notifyChanged();
    }

    getRecordForDay(date, dayIndex) {
        const records = this.getRecords();
        const dateStr = toLocalDateStr(date);
        return records[dateStr]?.[dayIndex] || null;
    }

    // 指定日付・曜日の記録を削除する（誤って追加した記録の取り消し用）
    deleteRecordForDate(dateStr, dayIndex) {
        const records = this.getRecords();
        if (!records[dateStr]) return;

        delete records[dateStr][dayIndex];
        if (Object.keys(records[dateStr]).length === 0) {
            delete records[dateStr];
        }
        localStorage.setItem(STORAGE_KEYS.RECORDS, JSON.stringify(records));
        this.notifyChanged();
    }

    // 前回の記録を取得する。
    // 同じ曜日の記録を優先し、無ければ種目名一致の直近記録にフォールバックする。
    // excludeDateStr（省略時は今日・ローカル日付）は除外する（トレーニング中に自動保存された今回分を「前回の記録」として拾わないため）
    getLastRecord(exerciseName, excludeDateStr, preferredDayIndex, withRecordDate = false) {
        const records = this.getRecords();
        const allRecords = [];
        const excludeStr = excludeDateStr || toLocalDateStr();
        const names = new Set(exerciseLookupNames(exerciseName));

        for (const dateStr in records) {
            if (dateStr === excludeStr) continue;
            const dayEntries = records[dateStr];
            for (const dayIndex in dayEntries) {
                for (const name of names) {
                    if (dayEntries[dayIndex][name] && countFilledSets(dayEntries[dayIndex][name]) > 0) {
                        allRecords.push({
                            date: dateStr,
                            dayIndex: parseInt(dayIndex, 10),
                            data: dayEntries[dayIndex][name],
                            filled: countFilledSets(dayEntries[dayIndex][name])
                        });
                        break;
                    }
                }
            }
        }

        if (allRecords.length === 0) return null;

        const rank = (list) => list.slice().sort((a, b) => {
            const dateDiff = new Date(b.date) - new Date(a.date);
            if (dateDiff !== 0) return dateDiff;
            return b.filled - a.filled;
        });

        const preferred = preferredDayIndex === undefined || preferredDayIndex === null
            ? []
            : rank(allRecords.filter(r => r.dayIndex === Number(preferredDayIndex)));
        // 曜日ごとに別種目として扱う種目は、他の曜日の記録を前回として使わない（重さが違うため）
        if (preferred.length === 0 && historyDayFilter(exerciseName, preferredDayIndex) !== null) return null;
        const ranked = preferred.length > 0 ? preferred : rank(allRecords);
        return withRecordDate ? { ...ranked[0].data, date: ranked[0].date } : ranked[0].data;
    }

    // その種目の記録が入っている日付一覧（新しい順）。aliases も含めて探す。
    // onlyDayIndex を指定するとその曜日の記録だけ（曜日ごとに別種目として扱う場合）。
    // 戻り値: [{ date, dayIndex, data }]（同じ日付に複数の曜日枠があれば入力の多い方）
    getExerciseHistory(exerciseName, excludeDateStr, onlyDayIndex = null) {
        const records = this.getRecords();
        const names = exerciseLookupNames(exerciseName);
        const byDate = {};

        for (const dateStr in records) {
            if (excludeDateStr && dateStr === excludeDateStr) continue;
            const dayEntries = records[dateStr];
            for (const dayIndex in dayEntries) {
                if (onlyDayIndex !== null && onlyDayIndex !== undefined && Number(dayIndex) !== Number(onlyDayIndex)) continue;
                for (const name of names) {
                    const data = dayEntries[dayIndex]?.[name];
                    if (!data) continue;
                    const filled = countFilledSets(data);
                    if (filled === 0) break;
                    if (!byDate[dateStr] || filled > byDate[dateStr].filled) {
                        byDate[dateStr] = { date: dateStr, dayIndex: parseInt(dayIndex, 10), data, filled };
                    }
                    break;
                }
            }
        }

        return Object.values(byDate).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    }

    // 最高記録の基準値（移行時は直近の記録、手動編集時はユーザーの指定値）。
    // { [personalBestKey(種目名, 曜日)]: { sets: [{weight, reps}], since: 'YYYY-MM-DD' } }
    // since より後の日付の記録だけが基準値と比較され、上回れば最高記録が更新される。
    getPersonalBests() {
        const data = this.readJson(STORAGE_KEYS.PERSONAL_BESTS, {});
        return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    }

    // manual: ユーザーが画面で指定した値。since 以前の記録は併記（2件目）にも使わない
    setPersonalBestBase(exerciseName, sets, since, dayIndex, manual = false) {
        if (!exerciseName) return;
        const key = personalBestKey(exerciseName, dayIndex);
        const all = this.getPersonalBests();
        const clean = (sets || []).map(p => {
            const w = p?.weight != null && p.weight !== '' ? parseFloat(p.weight) : NaN;
            const r = p?.reps != null && p.reps !== '' ? parseInt(p.reps, 10) : NaN;
            return { weight: Number.isNaN(w) ? null : w, reps: Number.isNaN(r) ? null : r };
        });
        while (clean.length > 0 && clean[clean.length - 1].reps == null) clean.pop();
        all[key] = { sets: clean, since: since || '', ...(manual && { manual: true }) };
        localStorage.setItem(STORAGE_KEYS.PERSONAL_BESTS, JSON.stringify(all));
        this.notifyChanged();
    }

    // セット番号ごとの最高記録を返す。各セットの最高は「実際に同じセットで出した重量と回数の組」で、
    // 重量優先で比較する（重量と回数を別々の日から寄せ集めない）。
    // 戻り値: [{ weight, reps, date, alt? } | null]。何も無ければ null。
    // alt は「最高記録より軽いが回数が ALT_BEST_REPS_GAP 以上多い」記録のうち一番重いもの（{ weight, reps, date }）。
    // dayIndex を渡すと、曜日ごとに分ける種目はその曜日の記録・基準値だけで判定する。
    getBestSetPairs(exerciseName, excludeDateStr, dayIndex) {
        if (!exerciseName) return null;
        const base = this.getPersonalBests()[personalBestKey(exerciseName, dayIndex)];
        const since = base?.since || '';
        const best = [];

        (base?.sets || []).forEach((pair, i) => {
            if (pair && pair.reps != null) best[i] = { weight: pair.weight ?? null, reps: pair.reps, date: since || null };
        });

        const history = this.getExerciseHistory(exerciseName, excludeDateStr, historyDayFilter(exerciseName, dayIndex));
        history.forEach(({ date, data }) => {
            if (base && date <= since) return;
            recordSetPairs(data).forEach((pair, i) => {
                if (isBetterSet(pair, best[i])) best[i] = { ...pair, date };
            });
        });

        // 併記する記録は過去のすべての記録から探す（基準日より前の記録も対象。手動で指定した場合は除く）
        best.forEach((top, i) => {
            let alt = null;
            const consider = (pair, date) => {
                if (!pair || pair.reps == null) return;
                if ((pair.weight ?? 0) >= (top.weight ?? 0) || pair.reps < top.reps + ALT_BEST_REPS_GAP) return;
                if (isBetterSet(pair, alt)) alt = { weight: pair.weight ?? null, reps: pair.reps, date };
            };
            consider(base?.sets?.[i], since || null);
            history.forEach(({ date, data }) => {
                if (base?.manual && date <= since) return;
                consider(recordSetPairs(data)[i], date);
            });
            if (alt) top.alt = alt;
        });

        if (best.length === 0) return null;
        for (let i = 0; i < best.length; i++) if (!best[i]) best[i] = null;
        return best;
    }

    // 旧API互換：{ perSetWeight, sets: [{weight, reps}], weight（最大重量）, setCount }
    getBestSets(exerciseName, excludeDateStr) {
        const pairs = this.getBestSetPairs(exerciseName, excludeDateStr || toLocalDateStr());
        if (!pairs) return null;
        const weights = pairs.filter(p => p && p.weight != null).map(p => p.weight);
        return {
            perSetWeight: new Set(weights).size > 1,
            sets: pairs.map(p => ({ weight: p?.weight != null ? String(p.weight) : '', reps: p?.reps != null ? String(p.reps) : '' })),
            weight: weights.length ? String(Math.max(...weights)) : '',
            setCount: pairs.length
        };
    }

    // 指定曜日の過去セッション一覧（新しい順）
    getSessionsForDay(dayIndex) {
        const records = this.getRecords();
        const sessions = [];

        for (const dateStr in records) {
            if (records[dateStr][dayIndex]) {
                sessions.push({
                    date: dateStr,
                    exercises: records[dateStr][dayIndex]
                });
            }
        }

        sessions.sort((a, b) => new Date(b.date) - new Date(a.date));
        return sessions;
    }

    // タイマー設定関連
    getTimerSettings() {
        return this.readJson(STORAGE_KEYS.TIMER_SETTINGS, DEFAULT_TIMER_SETTINGS) || DEFAULT_TIMER_SETTINGS;
    }

    setTimerSettings(settings) {
        localStorage.setItem(STORAGE_KEYS.TIMER_SETTINGS, JSON.stringify(settings));
        this.notifyChanged();
    }

    getTimerForDay(dayIndex) {
        const settings = this.getTimerSettings();
        return settings[dayIndex] || 70;
    }

    setTimerForDay(dayIndex, minutes) {
        const settings = this.getTimerSettings();
        settings[dayIndex] = minutes;
        this.setTimerSettings(settings);
    }

    // バックアップ書き出し日時の記録
    getLastExportAt() {
        const raw = localStorage.getItem(STORAGE_KEYS.LAST_EXPORT_AT);
        return raw ? parseInt(raw) : null;
    }

    setLastExportAt(timestamp) {
        localStorage.setItem(STORAGE_KEYS.LAST_EXPORT_AT, String(timestamp));
    }

    // 下書きは「どの日付のトレーニングのものか」も保存し、別の日（翌週の同じ曜日など）には復元しない。
    // （曜日だけで保存していた頃は「終了」を押さないと先週の入力が今週に黒字で入っていた）
    getDraft(dayIndex, dateStr) {
        const drafts = this.readJson(STORAGE_KEYS.DRAFTS, {});
        const draft = drafts[dayIndex] || null;
        if (!draft || !dateStr) return draft;
        const dates = this.readJson(STORAGE_KEYS.DRAFT_DATES, {});
        return dates[dayIndex] === dateStr ? draft : null;
    }

    saveDraft(dayIndex, draft, dateStr) {
        const drafts = this.readJson(STORAGE_KEYS.DRAFTS, {});
        drafts[dayIndex] = draft;
        localStorage.setItem(STORAGE_KEYS.DRAFTS, JSON.stringify(drafts));
        if (dateStr) {
            const dates = this.readJson(STORAGE_KEYS.DRAFT_DATES, {});
            dates[dayIndex] = dateStr;
            localStorage.setItem(STORAGE_KEYS.DRAFT_DATES, JSON.stringify(dates));
        }
        this.notifyChanged();
    }

    clearDraft(dayIndex) {
        const drafts = this.readJson(STORAGE_KEYS.DRAFTS, {});
        delete drafts[dayIndex];
        localStorage.setItem(STORAGE_KEYS.DRAFTS, JSON.stringify(drafts));
        const dates = this.readJson(STORAGE_KEYS.DRAFT_DATES, {});
        delete dates[dayIndex];
        localStorage.setItem(STORAGE_KEYS.DRAFT_DATES, JSON.stringify(dates));
        this.notifyChanged();
    }

    // 進捗は「通し番号」ではなく種目ID＋セット番号で保存する。
    // 通し番号だと、集中モードを抜けた後に種目の並び替え・追加・削除をした場合に
    // 全く別の種目/セットを指してしまうため。
    // 別の日（翌週の同じ曜日など）の進捗からは再開しない
    getFocusProgress(dayIndex, dateStr) {
        const data = this.readJson(STORAGE_KEYS.FOCUS_PROGRESS, {});
        const entry = data[dayIndex];
        if (!entry || typeof entry !== 'object' || !entry.exerciseId) return null;
        if (dateStr && entry.date !== dateStr) return null;
        return entry;
    }

    setFocusProgress(dayIndex, exerciseId, setIndex, dateStr) {
        const data = this.readJson(STORAGE_KEYS.FOCUS_PROGRESS, {});
        data[dayIndex] = { exerciseId, setIndex, date: dateStr || '' };
        localStorage.setItem(STORAGE_KEYS.FOCUS_PROGRESS, JSON.stringify(data));
        this.notifyChanged();
    }

    clearFocusProgress(dayIndex) {
        const data = this.readJson(STORAGE_KEYS.FOCUS_PROGRESS, {});
        delete data[dayIndex];
        localStorage.setItem(STORAGE_KEYS.FOCUS_PROGRESS, JSON.stringify(data));
        this.notifyChanged();
    }
}

const storage = new Storage();
