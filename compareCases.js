// Each drawing uses the same role labels on both sides for visual inspection.
// IDs remain unique across the whole tree. The matcher uses the tree topology.
const node = (label, ...children) => ({ label, children });
const fan = (label, count) => node(label, ...Array.from({ length: count }, (_, i) => node(label + (i + 1))));

function makeSide(rootId, branches, roleScope) {
  function addId({ label, children }) {
    return { id: rootId + "-" + label, label, comparisonKey: roleScope && roleScope + "/" + label, children: children.map(addId) };
  }
  return { id: rootId, label: rootId, comparisonKey: roleScope, children: branches.map(addId) };
}

const crown = fan("F", 3);
const elbow = node("P", node("S"), node("T", fan("U", 2)));
const stem = node("H", node("J", node("K")));
const steppedFan = node("F", fan("J", 4), node("K"));
const core = node("M", node("Y", fan("W", 2), node("Z")), fan("N", 2));

const reordered = {
  title: "排列顺序不同",
  left: [crown, elbow, stem],
  right: [stem, crown, node("P", node("T", fan("U", 2)), node("S"))]
};

const reattached = {
  title: "连接关系不同",
  left: [node("P", fan("F", 3), node("C", node("C1"))), node("Q", node("H", node("J", node("K"))), fan("D", 2))],
  right: [node("P", fan("F", 3), fan("D", 2)), node("Q", node("H", node("J", node("K"))), node("C", node("C1")))]
};

const definitions = [
  reordered,
  {
    title: "叶节点数量不同",
    left: [crown, node("H", fan("J", 2), node("K", node("T"))), node("L")],
    right: [fan("F", 5), node("H", fan("J", 2), node("K", node("T"))), node("L")]
  },
  {
    title: "完整分支不同",
    left: [crown, elbow],
    right: [crown, node("X", fan("Y", 2), node("Z")), elbow]
  },
  {
    title: "局部深度不同",
    left: [node("P", node("S"), node("T")), steppedFan, node("L")],
    right: [node("P", node("S"), node("T", node("V", node("W")))), steppedFan, node("L")]
  },
  reattached,
  {
    title: "整体不同，局部相同",
    left: [core, node("H", node("J", node("K", node("T"))))],
    right: [fan("F", 4), node("S", node("R")), core],
  }
];

const comparisonCases = definitions.map(({ title }, i) => {
  const id = String(i + 1);
  return { id, title, a: "A" + id, b: "B" + id };
});

export const comparisonDataset = {
  id: "comparisonCases",
  label: "六组子树比较",
  description: "在同一棵树中选择 G1 至 G6 下的 A、B 分支，比较六种结构关系。",
  suggestedCompare: ["A1", "B1"],
  root: {
    id: "comparison-root", label: "六组比较",
    children: comparisonCases.map(({ id, title, a, b }, i) => ({
      id: "G" + id, label: "G" + id + " · " + title,
      children: [makeSide(a, definitions[i].left, id), makeSide(b, definitions[i].right, id)]
    }))
  }
};

const paradigms = [
  { ...reordered, title: "同构重排" },
  {
    title: "单侧有额外结构",
    left: [crown, elbow, stem],
    right: [
      fan("F", 4),
      node("P", ...elbow.children, fan("X", 2)),
      node("H", node("J", node("K", node("V"))))
    ]
  },
  {
    title: "双侧各有独有结构",
    left: [fan("F", 4), stem, elbow],
    right: [crown, node("H", node("J", node("K", node("V")))), elbow]
  },
  { ...reattached, title: "节点相同，连接不同" },
  {
    title: "整体不同，局部同构",
    // Select the outer roots to test structural matching across depths.
    // This pair does not provide comparison keys to the highlighter.
    topologyOnly: true,
    left: [core, node("H", node("J", node("K", node("T"))))],
    right: [fan("F", 4), node("S", node("R", core)), node("L")]
  }
];

export const fiveCaseDataset = {
  id: "fiveComparisons",
  label: "五类子树比较",
  description: "在同一棵树中选择各组 A、B 根节点进行比较。",
  suggestedCompare: ["A1", "B1"],
  root: {
    id: "five-comparison-root", label: "五类比较",
    children: paradigms.map(({ title, left, right, topologyOnly }, i) => {
      const number = i + 1;
      const roleScope = topologyOnly ? undefined : "G" + number;
      return {
        id: "G" + number, label: "G" + number + " · " + title,
        children: [makeSide("A" + number, left, roleScope), makeSide("B" + number, right, roleScope)]
      };
    })
  }
};

const multiFork = fan("F", 2);
const multiStem = node("H", node("J"));
const triadBranch = node("P", node("P1"));

export const multiComparisonDataset = {
  id: "multiComparisons",
  label: "三棵与四棵子树比较",
  description: "先比较 A、B、C，再加入 D。观察 F 和 H 的共同结构、只在前三棵出现的 P，以及未选的对照分支 U。",
  suggestedCompare: ["A", "B", "C"],
  root: {
    id: "multi-comparison-root", label: "多子树比较",
    children: [
      makeSide("A", [multiFork, multiStem, triadBranch], "multi"),
      makeSide("B", [fan("F", 3), multiStem, triadBranch], "multi"),
      // Place the unselected control between targets to expose unrelated movement.
      { ...makeSide("U", [node("U1", node("U2")), node("U3")]), label: "U · 对照" },
      makeSide("C", [triadBranch, fan("F", 3), node("H", node("J", node("V")))], "multi"),
      makeSide("D", [multiStem, multiFork, node("X", node("X1"))], "multi")
    ]
  }
};
