import {
  LogIn, LogOut, FunctionSquare, Share2, BookOpen, Minimize2, Grid2x2, Shuffle, Repeat,
  AlignJustify, Grid3x3, Boxes, LayoutGrid, SplitSquareHorizontal, Maximize2, StretchHorizontal,
  RotateCw, RotateCcw, Repeat2, ArrowLeftRight, Clock3, Eye, Focus, GitMerge, MapPin,
  ArrowRightToLine, ArrowLeftFromLine, ArrowRight, SlidersHorizontal, Sliders, Layers3,
  Component, Activity, CircleSlash, CircleSlash2, ArrowDownWideNarrow, ArrowDownNarrowWide,
  Minimize, Scaling, Zap, Percent, Sigma, Waves, Sparkle, Plus, Link2, X, Divide, Minus,
  Scissors, Target, Settings2, TrendingUp, GitBranch, GitFork, Trees, Rocket, Crosshair,
  Dices, Swords, BarChart3, MessageSquare, Package, type LucideIcon,
} from "lucide-react";

// Maps each LAYER_REGISTRY `type` to a real icon component. Replaces the emoji/glyph
// strings in layerRegistry.ts's `icon` field (never rendered directly anymore).
export const LAYER_ICONS: Record<string, LucideIcon> = {
  input: LogIn,
  output: LogOut,
  lambda: FunctionSquare,

  dense: Share2,
  embedding: BookOpen,
  flatten: Minimize2,
  reshape: Grid2x2,
  permute: Shuffle,
  repeat_vector: Repeat,

  conv1d: AlignJustify,
  conv2d: Grid3x3,
  conv3d: Boxes,
  depthwise_conv2d: LayoutGrid,
  separable_conv2d: SplitSquareHorizontal,
  conv2d_transpose: Maximize2,
  conv1d_transpose: StretchHorizontal,

  lstm: RotateCw,
  gru: RotateCcw,
  simple_rnn: Repeat2,
  bidirectional: ArrowLeftRight,
  time_distributed: Clock3,

  multi_head_attention: Eye,
  self_attention: Focus,
  cross_attention: GitMerge,
  positional_encoding: MapPin,
  transformer_encoder: ArrowRightToLine,
  transformer_decoder: ArrowLeftFromLine,
  feed_forward: ArrowRight,

  batch_norm: SlidersHorizontal,
  layer_norm: Sliders,
  group_norm: Layers3,
  instance_norm: Component,
  rms_norm: Activity,

  dropout: CircleSlash,
  spatial_dropout1d: CircleSlash2,
  spatial_dropout2d: CircleSlash2,
  alpha_dropout: CircleSlash,

  max_pool1d: ArrowDownWideNarrow,
  max_pool2d: ArrowDownWideNarrow,
  avg_pool1d: ArrowDownNarrowWide,
  avg_pool2d: ArrowDownNarrowWide,
  global_avg_pool2d: Minimize,
  global_max_pool2d: Minimize,
  adaptive_avg_pool2d: Scaling,

  relu: Zap,
  leaky_relu: Zap,
  gelu: Zap,
  silu: Zap,
  softmax: Percent,
  sigmoid: Sigma,
  tanh_act: Waves,
  mish: Sparkle,

  add: Plus,
  concatenate: Link2,
  multiply: X,
  average: Divide,
  subtract: Minus,
  split: Scissors,

  cross_entropy: Target,
  mse_loss: Target,
  bce_loss: Target,

  adam: Settings2,
  adamw: Settings2,
  sgd: Settings2,
  rmsprop: Settings2,

  linear_regression: TrendingUp,
  logistic_regression: GitBranch,
  decision_tree: GitFork,
  random_forest: Trees,
  adaboost: Rocket,
  knn: MapPin,
  kmeans: Crosshair,
  naive_bayes: Dices,
  svm: Swords,
  density_estimation: BarChart3,

  comment: MessageSquare,
  group_box: Package,
};

export function getLayerIcon(type: string): LucideIcon {
  return LAYER_ICONS[type] || Boxes;
}
