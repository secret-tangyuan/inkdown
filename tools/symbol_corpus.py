# -*- coding: utf-8 -*-
"""符号语料的统一入口。

端侧符号模型要的是"一个符号一组笔画"，不同来源的语料形状差别很大，
这里统一成同一种东西：

    (标签, [笔画, ...])        笔画 = [(x, y), ...]

四种来源：

- ``symbols-a``：符号语料（CSV 表格格式）。一条记录就是一个符号，逐笔带时间戳，
  天然就是上面的形状。
- ``symbols-b``：符号语料（JSON 快照格式）。同样的形状，类别更多。
- ``jsonl``：通用格式，任何语料都能先转成它。
- ``inkml``：任意 InkML 语料目录。文件里带真值分组的记号各算一条，
  没分组的整式按整式算一条。InkML 是通用格式，不是某个数据集的专有格式。

每一份来源都可以再叠一层加噪副本（``--noise``）：原样与加噪两份并列，
模型既见过工整的写法，也见过手抖一点的写法。**原数据一个字节都不动。**

各类语料在本地是什么形状、怎么准备，见本文件各语料类的文档字符串。
坐标一律按原始值给出去：渲染那一层自己按包围盒归一化，
在这里先缩一遍会把笔画粗细的比例改掉。

样本是按个给的（生成器），不是一次性全塞进内存 ——
十几万条样本一次性读进来，Python 里光元组就要几百兆。
"""
import base64
import csv
import glob
import hashlib
import json
import os
import sys
from collections import Counter

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from inkml_parse import parse_inkml  # noqa: E402

# 语料不进仓库：使用者自己下载到这些地方
DEFAULT_SYMBOLS_A_ROOT = 'data/raw/symbols-a'
DEFAULT_SYMBOLS_B_ROOT = 'data/raw/symbols-b'
DEFAULT_JSONL_ROOT = 'data/corpus'
DEFAULT_INKML_ROOT = 'data/raw/inkml'

# 找语料时绕开的目录：动辄上 G，目录树不小
_HEAVY_DIRS = {'android-sdk', 'toolchains', 'llama', 'llama-src', 'models',
               'node_modules'}

# 缓存文件的格式版本：布局一改就把它加一，旧缓存自然作废
# 5 = inkml 解析改成按通道数读（三通道的时间戳不再被当成坐标）
_CACHE_FORMAT = 5


def _has_truth(path):
    """这个目录下的 inkml 文件带不带真值标注（truth annotation）。

    看头几个文件就够：一份语料要么整份都带标注，要么整份都不带。
    判据用的是标注本身的属性名，不是任何目录名。
    """
    seen = 0
    for dirpath, dirnames, filenames in os.walk(path):
        dirnames.sort()
        for name in sorted(filenames):
            if not name.endswith('.inkml'):
                continue
            seen += 1
            if seen > 3:
                return False
            try:
                with open(os.path.join(dirpath, name), 'r',
                          encoding='utf-8', errors='replace') as fh:
                    head = fh.read(65536)
            except OSError:
                continue
            if 'type="truth"' in head:
                return True
    return False


def split_shape(name):
    """目录名像是哪一套划分：'train' / 'test' / None。

    **认形状，不认死名字。** 发布包里的原始目录名千奇百怪
    （有的大写、有的小写、有的还带后缀），按前缀认才认得全。
    """
    low = name.lower()
    if low.startswith('train'):
        return 'train'
    if low.startswith('test') or low.startswith('valid'):
        return 'test'
    return None


# 各划分最常见的写法：这些名字优先于其他同形状的目录
COMMON_SPLIT_NAMES = {
    'train': ('train', 'training'),
    'test': ('test', 'testing'),
}


class Corpus:
    """语料基类。"""

    def __init__(self, root):
        self.root = root

    def samples(self, split):
        """按个给样本的生成器：(标签, 笔画)。"""
        raise NotImplementedError

    def label_counts(self, split):
        """各类样本数。走的是同一个生成器，不额外占内存。"""
        c = Counter()
        for lb, _ in self.samples(split):
            c[lb] += 1
        return c

    def describe(self):
        return self.root

    def source_files(self, split):
        """这一份语料是从哪些文件来的。

        缓存的键由它算出来：源文件动了（大小或修改时间变了），
        缓存就作废。给不出来（0 个文件）就不缓存。
        """
        return []


class InkmlCorpus(Corpus):
    """InkML 语料目录。

    目录里按 train / test 分开是最常见的摆法；没有分开时，
    训练用全部文件，评测那一份会是空的（调用方会看到 0 条）。

    训练与测试目录可能在根下面再套几层（语料常常按来源分目录摆），
    所以找不到的时候往下找一层再找。

    **目录名按形状认，不认死名字**（见 `split_shape`）：
    训练那套叫 train 开头，评测那套叫 test / valid 开头。

    同一层有多个候选时的排序：

    1. 先认最常见的写法（``train`` / ``test`` / ``training`` / ``testing``）；
    2. 同样的形状里再挑**带真值标注**的那一份 ——
       只有笔迹没有标注的那份当评测集是没有用的；
    3. 还分不出来就按名字排，取第一个。
    """

    def _dirs(self, split):
        """这一套（train / test）的目录在哪。找不到就是 None。"""
        cands = []
        for dirpath, dirnames, _ in os.walk(self.root):
            depth = os.path.relpath(dirpath, self.root).count(os.sep)
            if depth >= 2:
                dirnames[:] = []
                continue
            for name in dirnames:
                if split_shape(name) != split:
                    continue
                p = os.path.join(dirpath, name)
                common = name.lower() in COMMON_SPLIT_NAMES[split]
                cands.append((0 if common else 1, 0 if _has_truth(p) else 1,
                              name.lower(), p))
            if cands:
                break
        if not cands:
            return None
        cands.sort()
        return cands[0][3]

    def files(self, split):
        if split == 'all':
            return sorted(glob.glob(os.path.join(self.root, '**', '*.inkml'), recursive=True))
        d = self._dirs(split)
        if d is None:
            return []
        return sorted(glob.glob(os.path.join(d, '**', '*.inkml'), recursive=True))

    def samples(self, split):
        for path in self.files(split):
            try:
                strokes, groups = parse_inkml(path)
            except Exception:
                continue
            if not strokes:
                continue
            if not groups:
                # 没有分组的整式：当成一个符号
                yield ('\\expression', strokes)
                continue
            for lb, refs in groups:
                valid = [r for r in refs if 0 <= r < len(strokes)]
                if not valid or not lb:
                    continue
                yield (lb, [strokes[r] for r in valid])

    def source_files(self, split):
        return self.files(split)


class SymbolCsvCorpus(Corpus):
    """符号语料（CSV 表格格式）。

    解开后是几个 csv。**按形状认，不认死文件名**：

    - **类别表**：把记录里的编号换成 LaTeX 标签。
      第一列是编号，第二列是标签，后面可能还跟着统计列。
    - **数据表**：一行一条记录，第三列是笔画 JSON
      （一层是笔画，一层是点，x / y / time）。

    训练与评测按**文件名里含不含 train / test**（不分大小写）来分；
    名字里两者都没有的数据表算 ``all``（只有一份数据表时就是这种情况）。
    ``all`` 的顺序是稳定的：训练在前，评测在后，其余最后。

    表头：第一行第一格不是整数编号，就当表头跳过。
    列一律按位置读 —— 第一列编号，第二列书写者编号，第三列笔画。

    一条记录就是一个符号，天然就是"标签 + 一组笔画"。
    """

    # csv 里各列用分号隔开
    DELIMITER = ';'

    # 判形状时看前面几行就够：一份 csv 要么是类别表，要么是数据表
    _SHAPE_ROWS = 50

    def __init__(self, root, split_by_writer=False):
        super().__init__(root)
        self.split_by_writer = split_by_writer
        self._labels = None
        self._tables = None

    def _csv_files(self):
        """语料根目录下的 csv。"""
        try:
            names = os.listdir(self.root)
        except OSError:
            return []
        out = [os.path.join(self.root, n) for n in sorted(names)
               if n.lower().endswith('.csv')
               and os.path.isfile(os.path.join(self.root, n))]
        return out

    def _data_tables(self):
        """数据表：[(路径, 划分)]，顺序稳定（训练、评测、其余）。"""
        if self._tables is None:
            tables = []
            for path in self._csv_files():
                if _is_data_table(path, self.DELIMITER, self._SHAPE_ROWS):
                    tables.append((path, _split_of_name(path)))
            order = {'train': 0, 'test': 1, None: 2}
            tables.sort(key=lambda t: (order[t[1]], t[0]))
            self._tables = tables
        return self._tables

    def _category_path(self):
        """类别表：csv 里第一个不是数据表的那个。"""
        data = {p for p, _ in self._data_tables()}
        for path in self._csv_files():
            if path not in data:
                return path
        return None

    def labels(self):
        """编号 -> LaTeX 标签（第一列编号，第二列标签）。"""
        if self._labels is None:
            table = {}
            path = self._category_path()
            if path:
                with open(path, 'r', encoding='utf-8', errors='replace', newline='') as f:
                    for i, row in enumerate(csv.reader(f, delimiter=self.DELIMITER)):
                        if i == 0 and not _is_index_cell(row):
                            continue
                        if len(row) < 2:
                            continue
                        table[row[0].strip()] = row[1].strip()
            self._labels = table
        return self._labels

    def _paths(self, split):
        tables = self._data_tables()
        if self.split_by_writer:
            # 按书写者切的时候，所有的数据表都要看：
            # 同一个人可能在几个文件里都出现过，
            # 只看其中一个文件切出来的两边仍然是这个人写的。
            return [p for p, _ in tables]
        if split == 'all':
            return [p for p, _ in tables]
        return [p for p, s in tables if s == split]

    def _writer_side(self, writer):
        """按书写者切：同一个人的字不会同时出现在训练与评测两边。"""
        try:
            h = int(writer)
        except ValueError:
            return 'train'
        return 'test' if h % 10 == 0 else 'train'

    def samples(self, split):
        table = self.labels()
        for path in self._paths(split):
            if not os.path.exists(path):
                continue
            with open(path, 'r', encoding='utf-8', errors='replace', newline='') as f:
                for i, row in enumerate(csv.reader(f, delimiter=self.DELIMITER)):
                    if i == 0 and not _is_index_cell(row):
                        continue
                    if len(row) < 3:
                        continue
                    ident = row[0].strip()
                    writer = row[1].strip()
                    if self.split_by_writer and self._writer_side(writer) != split:
                        continue
                    label = table.get(ident)
                    if not label:
                        continue
                    strokes = _parse_csv_strokes(row[2])
                    if not strokes:
                        continue
                    yield label, strokes

    def source_files(self, split):
        return [p for p in self._paths(split) if os.path.exists(p)]


def _is_index_cell(row):
    """第一格是不是整数编号。表头那一格是名字，不是编号。"""
    if not row:
        return False
    try:
        int(row[0].strip())
    except (TypeError, ValueError):
        return False
    return True


def _looks_like_strokes(cell):
    """这一格是不是笔画 JSON（一层是笔画，一层是点）。"""
    body = cell.strip()
    if not body.startswith('['):
        return False
    try:
        data = json.loads(body)
    except ValueError:
        return False
    return isinstance(data, list)


def _is_data_table(path, delimiter, rows_to_check):
    """这份 csv 是不是数据表：数据行第三列是笔画 JSON。"""
    try:
        with open(path, 'r', encoding='utf-8', errors='replace', newline='') as f:
            for i, row in enumerate(csv.reader(f, delimiter=delimiter)):
                if i == 0 and not _is_index_cell(row):
                    continue
                if len(row) >= 3 and _looks_like_strokes(row[2]):
                    return True
                if i >= rows_to_check:
                    break
    except OSError:
        return False
    return False


def _split_of_name(path):
    """文件名像哪一套划分：'train' / 'test' / None（都不像）。"""
    low = os.path.basename(path).lower()
    if 'train' in low:
        return 'train'
    if 'test' in low:
        return 'test'
    return None


def _parse_csv_strokes(body):
    """笔画字段是 JSON：[[{x, y, time}, ...], [...]]。"""
    body = body.strip()
    if not body:
        return []
    try:
        data = json.loads(body)
    except ValueError:
        return []
    strokes = []
    for stroke in data:
        pts = []
        for p in stroke:
            try:
                pts.append((float(p['x']), float(p['y'])))
            except (KeyError, TypeError, ValueError):
                continue
        if pts:
            strokes.append(pts)
    return strokes


class SymbolSnapshotCorpus(Corpus):
    """符号语料（JSON 快照格式）。

    快照是一个 json：键是 base64 编码的类别名（TeX 字形名），
    值是记录列表，每条记录形如 {"strokes": [[{"x": .., "y": ..}, ...], ...]}。
    坐标已经归一化到 [0, 1]。

    类别比 CSV 表格格式那份多一倍，但**同样没有** `=` `(` `)` 这些基本记号。
    """

    def samples(self, split):
        path = os.path.join(self.root, 'snapshot.json')
        if not os.path.exists(path):
            return
        with open(path, 'r', encoding='utf-8', errors='replace') as f:
            data = json.load(f)
        # 快照里没有书写者的信息，按记录顺序每十条留一条当评测 ——
        # 不切的话训练与评测是同一批数据，量出来的准确率是虚的。
        index = 0
        for key, records in data.items():
            label = _snapshot_label(key)
            if not label:
                continue
            for rec in records:
                side = 'test' if index % 10 == 0 else 'train'
                index += 1
                if side != split:
                    continue
                strokes = []
                for stroke in rec.get('strokes', []):
                    pts = []
                    for p in stroke:
                        try:
                            pts.append((float(p['x']), float(p['y'])))
                        except (KeyError, TypeError, ValueError):
                            continue
                    if pts:
                        strokes.append(pts)
                if strokes:
                    yield label, strokes

    def source_files(self, split):
        path = os.path.join(self.root, 'snapshot.json')
        return [path] if os.path.exists(path) else []


def _snapshot_label(key):
    """base64 的类别名 -> LaTeX 标签。

    名字长这样 ``amssymb-OT1-_leq``：包名 + 字形名。
    去掉前缀，字形名前面加个反斜杠就是标签 ——
    认不出来的（空的、含空格或花括号的）就丢掉。
    """
    try:
        name = base64.b64decode(key).decode('utf-8')
    except Exception:
        return None
    glyph = name.split('-', 2)[-1]
    if not glyph.startswith('_'):
        return None
    glyph = glyph[1:]
    if not glyph or ' ' in glyph:
        return None
    return '\\' + glyph


class NoisyCorpus(Corpus):
    """某个语料的加噪副本。

    读法与被包的语料一样，只是每个样本的坐标都加了一点抖动。
    抖动的幅度按这一条样本自己的笔画范围算 —— 同一个符号不管写得
    大还是小，抖动的相对幅度一样。

    **原数据一个字节都不动。** 这一层是在读的时候现算的：
    语料目录里存的还是原样，加噪副本只存在于喂给模型的那一路。
    要一份落盘的副本，用 tools/make_noisy_corpus.py。
    """

    def __init__(self, corpus, sigma=0.02, seed=0):
        super().__init__(corpus.root + ' +noise')
        self.corpus = corpus
        self.sigma = sigma
        self.seed = seed

    def samples(self, split):
        rng = np.random.default_rng(self.seed)
        for label, strokes in self.corpus.samples(split):
            yield label, _add_noise(strokes, self.sigma, rng)

    def label_counts(self, split):
        return self.corpus.label_counts(split)

    def source_files(self, split):
        return self.corpus.source_files(split)

    def describe(self):
        return self.corpus.describe() + ' +noise'


def _add_noise(strokes, sigma, rng):
    """给一组笔画加噪：每个点按笔画范围的比例抖动。

    抖的是坐标，不是加新点 —— 笔画数量与顺序不变，
    形状还是原来那个形状，只是手抖了一点。
    """
    if not strokes:
        return strokes
    xs = [p[0] for st in strokes for p in st]
    ys = [p[1] for st in strokes for p in st]
    if not xs:
        return strokes
    span = max(max(xs) - min(xs), max(ys) - min(ys))
    if span <= 0:
        return strokes
    scale = span * sigma
    out = []
    for st in strokes:
        out.append([(x + float(rng.normal(0.0, scale)), y + float(rng.normal(0.0, scale)))
                    for x, y in st])
    return out


class JsonlCorpus(Corpus):
    """通用格式：一行一条样本。

    ``{"label": "x", "strokes": [[[x, y], ...], ...]}``

    任何语料都能先转成这个格式（tools/build_corpus.py），
    转好之后训练与评测就与来源无关了。
    """

    def samples(self, split):
        name = {'train': 'train.jsonl', 'test': 'test.jsonl'}.get(split)
        if name is None:
            return
        path = os.path.join(self.root, name)
        if not os.path.exists(path):
            return
        with open(path, 'r', encoding='utf-8', errors='replace') as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    row = json.loads(line)
                except ValueError:
                    continue
                strokes = [[(float(p[0]), float(p[1])) for p in s] for s in row.get('strokes', [])]
                if not strokes or not row.get('label'):
                    continue
                yield row['label'], strokes

    def source_files(self, split):
        name = {'train': 'train.jsonl', 'test': 'test.jsonl'}.get(split)
        if name is None:
            return []
        path = os.path.join(self.root, name)
        return [path] if os.path.exists(path) else []


class CombinedCorpus(Corpus):
    """几个语料接起来用。"""

    def __init__(self, corpora):
        super().__init__(' + '.join(c.describe() for c in corpora))
        self.corpora = corpora

    def samples(self, split):
        for c in self.corpora:
            yield from c.samples(split)

    def label_counts(self, split):
        c = Counter()
        for corpus in self.corpora:
            c.update(corpus.label_counts(split))
        return c

    def source_files(self, split):
        out = []
        for corpus in self.corpora:
            out.extend(corpus.source_files(split))
        return out


class CachedCorpus(Corpus):
    """把解析好的样本缓存到磁盘。

    解析不便宜：符号语料每一行都是一段 JSON，十几万行；
    表达式语料是几千个 InkML 文件。每轮训练与评测都要重来一遍，
    而语料本身很少变。缓存存的是解析后的笔画（CSR 式平铺：
    所有点连成一条，每条样本与每一笔各有一组偏移）。

    缓存的键由源文件的路径、大小、修改时间算出来 ——
    源动了缓存自动作废，语料换了也不会读到旧的那份。
    缓存坏了（读不出来）就当没有，重新解析一遍。
    """

    def __init__(self, corpus, cache_dir=None):
        super().__init__(corpus.root)
        self.corpus = corpus
        self.cache_dir = cache_dir or os.environ.get('INKDOWN_CORPUS_CACHE', 'data/corpus-cache')

    def describe(self):
        return self.corpus.describe()

    def source_files(self, split):
        return self.corpus.source_files(split)

    def _key(self, split):
        files = self.corpus.source_files(split)
        if not files:
            return None
        h = hashlib.sha1()
        h.update(f'|fmt={_CACHE_FORMAT}'.encode('utf-8'))
        for path in sorted(files):
            try:
                st = os.stat(path)
            except OSError:
                return None
            h.update(f'{os.path.abspath(path)}|{st.st_size}|{st.st_mtime_ns}\n'.encode('utf-8'))
        h.update(f'|split={split}'.encode('utf-8'))
        return h.hexdigest()[:24]

    def _path(self, split):
        key = self._key(split)
        if key is None:
            return None
        return os.path.join(self.cache_dir, f'{key}.npz')

    def _read(self, path):
        with np.load(path, allow_pickle=False) as z:
            labels = z['labels']
            points = z['points']
            soff = z['soff']
            spoff = z['spoff']
        # 先把偏移对一遍：读到一半才发现对不上的话，
        # 调用方已经拿到前半截样本了，再重新解析一遍就重了
        if (len(soff) != len(labels) + 1 or len(spoff) - 1 != int(soff[-1])
                or int(spoff[-1]) != len(points) or int(soff[0]) != 0 or int(spoff[0]) != 0):
            raise ValueError('缓存里的偏移对不上')
        for i in range(len(labels)):
            strokes = []
            for j in range(int(soff[i]), int(soff[i + 1])):
                seg = points[int(spoff[j]):int(spoff[j + 1])]
                strokes.append([(float(x), float(y)) for x, y in seg])
            yield str(labels[i]), strokes

    def _write(self, path, labels, points, soff, spoff):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        # 临时文件名带上进程号：两个进程同时写同一份缓存时不会互相覆盖
        tmp = f'{path}.{os.getpid()}.tmp'
        # 点存成 (P, 2)：偏移 spoff 按点数算，对得上这里的每行一个点。
        # 用 float64 存 —— float32 会把坐标截断几个 ulp，
        # 少数样本的像素正好卡在判定半径上，翻过来翻过去，
        # 缓存出来的训练集与不缓存的不是同一份。
        np.savez(tmp,
                 labels=np.array(labels, dtype='<U64'),
                 points=np.asarray(points, np.float64).reshape(-1, 2),
                 soff=np.asarray(soff, np.int64),
                 spoff=np.asarray(spoff, np.int64))
        os.replace(tmp + '.npz', path)

    def samples(self, split):
        path = self._path(split)
        if path and os.path.exists(path):
            try:
                yield from self._read(path)
                return
            except Exception:
                pass    # 缓存坏了就重新解析
        labels, soff, spoff = [], [0], [0]
        points = []
        done = False
        try:
            for lb, strokes in self.corpus.samples(split):
                labels.append(lb)
                for st in strokes:
                    spoff.append(spoff[-1] + len(st))
                    points.extend(st)
                # soff 是「每条样本」一格：记下这一条样本的笔画从第几笔开始
                soff.append(soff[-1] + len(strokes))
                yield lb, strokes
            done = True
        finally:
            # 只在整份读完时才写缓存：调用方中途掐断的话写出来的是半份。
            if done and path and labels:
                try:
                    self._write(path, labels, points, soff, spoff)
                except Exception:
                    pass


def make_corpus(dataset, root=None, split_by_writer=False, cache=True, noise=False):
    """dataset 是逗号隔开的来源名，每一项都可以带自己的目录。

    - ``all``：全都算上 —— 本地的 InkML 语料与符号语料
    - ``symbols-a``：符号语料（CSV 表格格式）
    - ``symbols-b``：符号语料（JSON 快照格式）
    - ``symbols-a-noise`` / ``symbols-b-noise``：上面两套的加噪副本
    - ``jsonl``：tools/build_corpus.py 转出来的通用格式
    - ``inkml``：任意 InkML 语料目录

    目录写在名字后面：``symbols-a=data/raw/symbols-a,jsonl=data/corpus``。
    只有一个来源时，``root`` 参数也认。

    ``noise=True`` 时整个语料都套上加噪副本 ——
    原样与加噪两份并列喂给模型，原数据不动。
    """
    specs = [d.strip() for d in dataset.split(',') if d.strip()]
    corpora = []
    for spec in specs:
        name, _, path = spec.partition('=')
        name = name.strip()
        path = path.strip()
        if name == 'all':
            # 三样都算上：本地那套 InkML 语料（算式整式的来源）
            # 与两套符号语料（真实笔迹的来源）。
            # 没有的那几样就是空的，不会出错。
            corpora.append(InkmlCorpus(inkml_root()))
            corpora.append(SymbolCsvCorpus(DEFAULT_SYMBOLS_A_ROOT, split_by_writer=split_by_writer))
            corpora.append(SymbolSnapshotCorpus(DEFAULT_SYMBOLS_B_ROOT))
        elif name == 'symbols-a':
            corpora.append(SymbolCsvCorpus(path or (root if len(specs) == 1 else None) or DEFAULT_SYMBOLS_A_ROOT,
                                      split_by_writer=split_by_writer))
        elif name == 'symbols-b':
            corpora.append(SymbolSnapshotCorpus(path or (root if len(specs) == 1 else None) or DEFAULT_SYMBOLS_B_ROOT))
        elif name == 'symbols-a-noise':
            base = path or (root if len(specs) == 1 else None) or DEFAULT_SYMBOLS_A_ROOT
            corpora.append(NoisyCorpus(SymbolCsvCorpus(base, split_by_writer=split_by_writer)))
        elif name == 'symbols-b-noise':
            base = path or (root if len(specs) == 1 else None) or DEFAULT_SYMBOLS_B_ROOT
            corpora.append(NoisyCorpus(SymbolSnapshotCorpus(base)))
        elif name == 'jsonl':
            corpora.append(JsonlCorpus(path or (root if len(specs) == 1 else None) or DEFAULT_JSONL_ROOT))
        elif name == 'inkml':
            d = path or (root if len(specs) == 1 else None)
            if not d:
                raise ValueError('inkml 语料要给出目录')
            corpora.append(InkmlCorpus(d))
        else:
            raise ValueError(f'不认识的语料：{name}')
    if not corpora:
        raise ValueError('没有指定语料')
    if len(corpora) == 1:
        corpus = corpora[0]
    else:
        corpus = CombinedCorpus(corpora)
    if noise:
        corpus = NoisyCorpus(corpus)
    return CachedCorpus(corpus) if cache else corpus


def inkml_root(explicit=None):
    """InkML 语料放在哪儿。

    仓库里不放语料：数据是使用者自己下载的。指路的顺序是
    命令行给的、环境变量 INKDOWN_INKML_ROOT、默认的 data/raw/inkml，
    都找不到就自己到 data/raw/ 底下找一个像样的语料目录 ——
    目录里有 train / test 这样的子目录才算数。
    """
    if explicit:
        return explicit
    env = os.environ.get('INKDOWN_INKML_ROOT')
    if env:
        return env
    if _has_split_dirs(DEFAULT_INKML_ROOT):
        return DEFAULT_INKML_ROOT
    found = discover_inkml_root()
    if found:
        return found
    return DEFAULT_INKML_ROOT


def _has_split_dirs(root):
    """这个目录下直接摆着 train / test 这样的子目录吗？"""
    if not os.path.isdir(root):
        return False
    try:
        names = os.listdir(root)
    except OSError:
        return False
    for name in names:
        if not os.path.isdir(os.path.join(root, name)):
            continue
        if split_shape(name) is not None:
            return True
    return False


def discover_inkml_root(base='data/raw', max_depth=6):
    """在 base 底下找一个 InkML 语料目录。

    认得出语料的样子：里面有 train 与 test 这样的子目录
    （按名字的形状认，不认死某个发布包的原始目录名）。
    只往下找 max_depth 层，也绕开那些大而无用的目录 ——
    安卓 SDK 与推理运行库动辄上 G，目录树不小。

    语料常常按来源分目录摆，空的壳目录也长得像语料目录。
    所以收集所有候选，挑**真的有 inkml 文件**的那个；
    都没有的话返回第一个候选。

    候选分两档：训练与评测两套都在的（正经语料）优先，
    只有一套的当备选 —— 源码树里随便一个 ``tests`` 目录不算数。
    """
    if not os.path.isdir(base):
        return None
    skip = _HEAVY_DIRS
    base_depth = base.rstrip(os.sep).count(os.sep)
    both = []
    loose = []
    for dirpath, dirnames, _ in os.walk(base):
        if dirpath.count(os.sep) - base_depth >= max_depth:
            dirnames[:] = []
            continue
        dirnames[:] = [d for d in dirnames if d not in skip]
        shapes = {split_shape(d) for d in dirnames}
        if 'train' in shapes and 'test' in shapes:
            both.append(dirpath)
        elif 'train' in shapes or 'test' in shapes:
            loose.append(dirpath)
    candidates = both or loose
    best = None
    best_n = 0
    for cand in candidates:
        n = len(InkmlCorpus(cand).files('all'))
        if n > best_n:
            best, best_n = cand, n
    if best:
        return best
    return candidates[0] if candidates else None


def inkml_tree_root(base=None):
    """InkML 语料**整棵树**的根目录。

    语料常常按来源分好几层摆着（哪一套 / 哪一年 / 哪一套划分），
    真正装文件的是叶子那几层。这里找的是**划分目录的公共祖先**：
    递归 glob 它，下面就是全部的语料文件，
    而 train / test 那一层还留在相对路径里（划分靠它认）。

    划分目录自己就是根的时候再往上退一层 —— 划分的名字要留在相对路径里，
    否则分不出哪边是训练、哪边是评测。

    不认任何具体目录名：摆法变了也照样找得到。
    """
    if base is None:
        base = os.environ.get('INKDOWN_INKML_ROOT') or DEFAULT_INKML_ROOT
    if not os.path.isdir(base):
        found = discover_inkml_root()
        base = found or base

    # 一遍走完：哪些目录底下真的有 inkml 文件（连祖先一起记下）
    leaves = []
    with_inkml = set()
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = [d for d in dirnames if d not in _HEAVY_DIRS]
        if not any(f.endswith('.inkml') for f in filenames):
            continue
        leaves.append(dirpath)
        p = dirpath
        while True:
            with_inkml.add(p)
            if p == base:
                break
            parent = os.path.dirname(p)
            if parent == p:
                break
            p = parent

    # 划分目录（名字像 train / test，且底下真的有 inkml 文件）
    splits = [d for d in with_inkml if split_shape(os.path.basename(d)) is not None]
    pool = splits or leaves
    if not pool:
        return base
    try:
        root = os.path.commonpath(pool)
    except ValueError:
        return base
    if splits and root != base and split_shape(os.path.basename(root)) is not None:
        root = os.path.dirname(root)
    # 统一用正斜杠：路径要拼进命令行与打印出来
    return root.replace(os.sep, '/')


def inkml_files(root, split='train'):
    """InkML 语料里的文件。"""
    return InkmlCorpus(root).files(split)
