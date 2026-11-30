// A, B and C each contain a fork (F), a short chain (H) and one leaf (L).
// IDs are only labels for inspection; recognition uses unordered tree shape.
function node(id, ...children) {
  return { id, label: id, children };
}

function motif(id, order, forkLeaves = 2) {
  const parts = {
    F: node(id + "F", ...Array.from({ length: forkLeaves }, (_, i) => node(id + "F" + (i + 1)))),
    H: node(id + "H", node(id + "H1")),
    L: node(id + "L")
  };
  return node(id, ...order.map(key => parts[key]));
}

export const structuralPatternDataset = {
  id: "structuralPatterns",
  label: "结构模式识别 · 重复与异常",
  suggestedPatternReference: "A",
  suggestedPatternParent: "P",
  description: "在 P 的五个子分支中，A、B、C 的形状相同，D 的叉多一片叶，X 向下形成长链。U 是选区外的对照分支。",
  root: node("R",
    node("P",
      motif("A", ["F", "H", "L"]),
      motif("B", ["L", "F", "H"]),
      node("X", node("X1", node("X2", node("X3", node("X4", node("X5")))))),
      motif("C", ["F", "L", "H"]),
      motif("D", ["H", "F", "L"], 3)
    ),
    node("U", node("U1"))
  )
};
