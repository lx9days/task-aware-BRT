// Labels are also node IDs so the suggested endpoints can be located on the canvas.
const node = (id, ...children) => ({ id, label: id, children });
const fork = id => node(id, node(id + "1"), node(id + "2"));
const stem = id => node(id, node(id + "1"));
const control = () => node("U", node("U1"), node("U2", node("U3")));

function singlePathTree() {
  const rightArm = node("A",
    fork("AS"),
    node("B", node("C", fork("CS"), node("T")), fork("BS"))
  );
  return node("R", node("V", node("L", node("S"), fork("LS")), rightArm), control());
}

function relationTree() {
  // Put the selected exits on the same side of each junction in the baseline.
  const split = node("K",
    ...Array.from({ length: 6 }, (_, i) => node("KS" + (i + 1))),
    node("E", node("X"), stem("ES")),
    node("Q", node("QS1"), node("QS2"), node("Y"), node("Z"))
  );
  return node("R", node("S", node("J", fork("JS"), split), fork("SS")), control());
}

function patternTree() {
  // The three spines have four steps numbered 0–3. F is a fork, H a stem,
  // and both retain their shapes when their positions around the spine change.
  const a = node("A0", fork("AF"),
    node("A1", stem("AH"), node("A2", node("A3"), fork("AK")), fork("AG"))
  );
  const b = node("B0",
    node("B1", fork("BG"), node("B2", stem("BK"), node("B3"), node("BX")), stem("BH")),
    fork("BF")
  );
  const c = node("C0",
    node("C1", fork("CG"), stem("CH"), node("C2", node("C3"), fork("CK"))),
    fork("CF")
  );
  return node("R", node("V", a, b, c), control());
}

export const pathDatasets = {
  pathTraceCase: {
    id: "pathTraceCase", label: "路径分析 · 单路径追踪",
    suggestedPaths: [["S", "T"]],
    description: "从 S 经 L 回到共同祖先 V，再沿 A、B、C 到 T。观察转角和两侧的分支。",
    root: singlePathTree()
  },
  pathRelationCase: {
    id: "pathRelationCase", label: "路径分析 · 多路径关系",
    suggestedPaths: [["S", "X"], ["S", "Y"], ["S", "Z"]],
    description: "三条路径共有 S–J–K。在 K 分向 E 与 Q，后两条在 Q 再分向 Y、Z。",
    root: relationTree()
  },
  pathPatternCase: {
    id: "pathPatternCase", label: "路径分析 · 沿途分支模式",
    suggestedPaths: [["A0", "A3"], ["B0", "B3"], ["C0", "C3"]],
    description: "三条路径各有三条边。第 0 步的叉形侧枝和第 1 步的叉形、短链相同，多处排列不同。第 2 步在 B 侧出现短链和额外叶节点。",
    root: patternTree()
  }
};
