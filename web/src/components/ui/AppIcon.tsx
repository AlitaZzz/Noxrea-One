/**
 * Project icon boundary.
 *
 * Business code imports icon components from this module only. The concrete
 * source can be custom SVG, Lucide, or another icon implementation without
 * leaking that choice into feature code.
 */
"use client";

import type { PromptIconKey } from "@leosa/shared/prompt-catalog";
import {
  Activity as LucideActivity,
  AlignCenter as LucideAlignCenter,
  AlignLeft as LucideAlignLeft,
  AlignRight as LucideAlignRight,
  ArrowLeft as LucideArrowLeft,
  ArrowLeftRight as LucideArrowLeftRight,
  ArrowUp as LucideArrowUp,
  Bold as LucideBold,
  Bot as LucideBot,
  CalendarDays as LucideCalendarDays,
  Camera as LucideCamera,
  Check as LucideCheck,
  ChevronDown as LucideChevronDown,
  ChevronLeft as LucideChevronLeft,
  ChevronRight as LucideChevronRight,
  ChevronUp as LucideChevronUp,
  CircleAlert as LucideCircleAlert,
  CirclePause as LucideCirclePause,
  CirclePlay as LucideCirclePlay,
  Clipboard as LucideClipboard,
  Clock3 as LucideClock3,
  Copy as LucideCopy,
  Crop as LucideCrop,
  Crown as LucideCrown,
  Database as LucideDatabase,
  Download as LucideDownload,
  FlipHorizontal as LucideFlipHorizontal,
  FlipVertical as LucideFlipVertical,
  Folder as LucideFolder,
  FolderOpen as LucideFolderOpen,
  FolderPlus as LucideFolderPlus,
  Gauge as LucideGauge,
  Globe as LucideGlobe,
  Grid2X2 as LucideGrid2X2,
  GripVertical as LucideGripVertical,
  Heading1 as LucideHeading1,
  Heading2 as LucideHeading2,
  Heading3 as LucideHeading3,
  Image as LucideImage,
  Info as LucideInfo,
  Italic as LucideItalic,
  Keyboard as LucideKeyboard,
  LayoutDashboard as LucideLayoutDashboard,
  Link2 as LucideLink2,
  List as LucideList,
  ListOrdered as LucideListOrdered,
  LoaderCircle,
  Lock as LucideLock,
  LogOut as LucideLogOut,
  Maximize as LucideMaximize,
  Minimize2 as LucideMinimize2,
  Minus as LucideMinus,
  Moon as LucideMoon,
  MoonStar as LucideMoonStar,
  MoreHorizontal as LucideMoreHorizontal,
  MousePointer2 as LucideMousePointer2,
  Pencil as LucidePencil,
  Plus as LucidePlus,
  Quote as LucideQuote,
  Redo2 as LucideRedo2,
  RefreshCw as LucideRefreshCw,
  RotateCw as LucideRotateCw,
  Scissors as LucideScissors,
  Search as LucideSearch,
  Sparkles as LucideSparkles,
  Square as LucideSquare,
  SquareDashed as LucideSquareDashed,
  SquareX as LucideSquareX,
  Star as LucideStar,
  StepBack as LucideStepBack,
  StepForward as LucideStepForward,
  Strikethrough as LucideStrikethrough,
  Sun as LucideSun,
  TriangleAlert as LucideTriangleAlert,
  Type as LucideType,
  Underline as LucideUnderline,
  Undo2 as LucideUndo2,
  Upload as LucideUpload,
  User as LucideUser,
  Video as LucideVideo,
  Wand2 as LucideWand2,
  Waypoints as LucideWaypoints,
  Workflow as LucideWorkflow,
  X as LucideX,
  ZoomIn as LucideZoomIn,
  ZoomOut as LucideZoomOut,
} from "lucide-react";
import type { ComponentProps, ComponentType, CSSProperties } from "react";

import { Back5sIcon } from "./icons/canvas/Back5sIcon";
import { CharacterFaceThreeViewIcon } from "./icons/canvas/CharacterFaceThreeViewIcon";
import { CharacterFourViewIcon } from "./icons/canvas/CharacterFourViewIcon";
import { CharacterThreeViewIcon } from "./icons/canvas/CharacterThreeViewIcon";
import { Forward3sIcon } from "./icons/canvas/Forward3sIcon";
import { ImageToPromptIcon } from "./icons/canvas/ImageToPromptIcon";
import { LightCorrectionIcon } from "./icons/canvas/LightCorrectionIcon";
import { NineGridIcon } from "./icons/canvas/NineGridIcon";
import { ProductThreeViewIcon } from "./icons/canvas/ProductThreeViewIcon";
import { Storyboard4Icon } from "./icons/canvas/Storyboard4Icon";
import { Storyboard25Icon } from "./icons/canvas/Storyboard25Icon";
import { ArrowExpandIcon } from "./icons/common/ArrowExpandIcon";
import { RainDropIcon } from "./icons/common/RainDropIcon";
import { Settings05Icon } from "./icons/common/Settings05Icon";
import { TrashIcon } from "./icons/common/TrashIcon";

export * from './icons/agent/ArrangeIcon';
export * from './icons/agent/AutoGenerateIcon';
export * from './icons/agent/CanvasStateIcon';
export * from './icons/agent/ConnectNodesIcon';
export * from './icons/agent/CreateNodeIcon';
export * from './icons/agent/DuplicateIcon';
export * from './icons/agent/HistoryIcon';
export * from './icons/agent/ManualGenerateIcon';
export * from './icons/agent/MoveIcon';
export * from './icons/agent/NewChatIcon';
export * from './icons/agent/NodeDetailIcon';
export * from './icons/agent/SelectIcon';
export * from './icons/agent/UndoTurnIcon';
export * from './icons/agent/UnlinkIcon';
export * from './icons/agent/UpdateNodeIcon';
export * from './icons/agent/ViewportFocusIcon';
export * from './icons/canvas/AgentIcon';
export * from './icons/canvas/AspectRatioIcon';
export * from './icons/canvas/AssetsIcon';
export * from './icons/canvas/Back5sIcon';
export * from './icons/canvas/BrushSizeIcon';
export * from './icons/canvas/CharacterFaceThreeViewIcon';
export * from './icons/canvas/CharacterFourViewIcon';
export * from './icons/canvas/CharacterThreeViewIcon';
export * from './icons/canvas/ClipCutLeftIcon';
export * from './icons/canvas/ClipCutRightIcon';
export * from './icons/canvas/ClipTrimIcon';
export * from './icons/canvas/CustomizeToolbarIcon';
export * from './icons/canvas/Forward3sIcon';
export * from './icons/canvas/Grid4Icon';
export * from './icons/canvas/Grid8Icon';
export * from './icons/canvas/Grid12Icon';
export * from './icons/canvas/GridLayoutIcon';
export * from './icons/canvas/GridSplitIcon';
export * from './icons/canvas/GroupGridIcon';
export * from './icons/canvas/GroupIcon';
export * from './icons/canvas/HideConnectionsIcon';
export * from './icons/canvas/HorizontalLayoutIcon';
export * from './icons/canvas/ImageAnnotationIcon';
export * from './icons/canvas/ImageToPromptIcon';
export * from './icons/canvas/LightCorrectionIcon';
export * from './icons/canvas/LightingIcon';
export * from './icons/canvas/MagnetIcon';
export * from './icons/canvas/MapPinIcon';
export * from './icons/canvas/MultiAngleIcon';
export * from './icons/canvas/NineGridIcon';
export * from './icons/canvas/PanelIcon';
export * from './icons/canvas/PanoramaIcon';
export * from './icons/canvas/ParamsIcon';
export * from './icons/canvas/PresetIcon';
export * from './icons/canvas/ProductThreeViewIcon';
export * from './icons/canvas/RedoIcon';
export * from './icons/canvas/ResetIcon';
export * from './icons/canvas/ResizeCornerIcon';
export * from './icons/canvas/SmartEditBrushToolIcon';
export * from './icons/canvas/SmartLayoutIcon';
export * from './icons/canvas/SpeedIcon';
export * from './icons/canvas/Storyboard4Icon';
export * from './icons/canvas/Storyboard25Icon';
export * from './icons/canvas/SunIcon';
export * from './icons/canvas/TextDecorationNoneIcon';
export * from './icons/canvas/ThermometerIcon';
export * from './icons/canvas/TimelineFilmIcon';
export * from './icons/canvas/TimelineSplitIcon';
export * from './icons/canvas/UndoIcon';
export * from './icons/canvas/UngroupIcon';
export * from './icons/canvas/VerticalAlignBottomIcon';
export * from './icons/canvas/VerticalAlignMiddleIcon';
export * from './icons/canvas/VerticalAlignTopIcon';
export * from './icons/canvas/VerticalLayoutIcon';
export * from './icons/common/ArrowExpandIcon';
export * from './icons/common/ChevronDownIcon';
export * from './icons/common/EyeIcon';
export * from './icons/common/EyeOffIcon';
export * from './icons/common/FilterIcon';
export * from './icons/common/ManageIcon';
export * from './icons/common/RainDropIcon';
export * from './icons/common/Settings05Icon';
export * from './icons/common/SpinnerIcon';
export * from './icons/director/DirCameraIcon';
export * from './icons/director/DirCaretIcon';
export * from './icons/director/DirCubeIcon';
export * from './icons/director/DirExpandIcon';
export * from './icons/director/DirEyeIcon';
export * from './icons/director/DirEyeOffIcon';
export * from './icons/director/DirFrameIcon';
export * from './icons/director/DirGroupIcon';
export * from './icons/director/DirImageIcon';
export * from './icons/director/DirMoveIcon';
export * from './icons/director/DirPersonIcon';
export * from './icons/director/DirRotateIcon';
export * from './icons/director/DirScaleIcon';
export * from './icons/director/DirSendIcon';
export * from './icons/director/DirShotIcon';
export * from './icons/director/DirUploadIcon';
export * from './icons/director/DirVideoIcon';
export * from './icons/director/NavSvg';
export * from './icons/media/FrameCaptureIcon';
export * from './icons/media/PauseIcon';
export * from './icons/media/PlayIcon';
export * from './icons/media/StopIcon';
export * from './icons/media/TextIcon';
export * from './icons/media/TextToVideoIcon';
export * from './icons/media/VideoCameraIcon';
export * from './icons/media/VideoFrameIcon';
export * from './icons/media/VideoRefIcon';
export * from './icons/media/VolumeMuteIcon';
export * from './icons/media/VolumeUpIcon';
export * from './icons/media/WaveIcon';
export * from './icons/models/AgnesIcon';
export * from './icons/models/ClaudeIcon';
export * from './icons/models/DeepSeekIcon';
export * from './icons/models/DoubaoIcon';
export * from './icons/models/FluxIcon';
export * from './icons/models/GeminiIcon';
export * from './icons/models/GLMIcon';
export * from './icons/models/GrokIcon';
export * from './icons/models/HappyHorseIcon';
export * from './icons/models/KimiIcon';
export * from './icons/models/KlingIcon';
export * from './icons/models/MiniMaxIcon';
export * from './icons/models/OpenAIIcon';
export * from './icons/models/QwenIcon';
export * from './icons/models/SeedanceIcon';
export * from './icons/models/SunoIcon';
export * from './icons/models/ViduIcon';
export * from './icons/theme/ThemeModeIcon';

// Generic icons are adapted to the project's 1em sizing contract. This keeps
// existing font-size/className usage stable while hiding Lucide's API.
type IconProps = ComponentProps<typeof LoaderCircle>;
type IconComponent = ComponentType<IconProps>;

function adaptIcon(Icon: IconComponent) {
  return function ProjectIcon({ size = "1em", ...props }: IconProps) {
    return <Icon {...props} size={size} />;
  };
}

const ApiOutlined = adaptIcon(LucideWaypoints);
const AppstoreOutlined = adaptIcon(LucideGrid2X2);
const ArrowLeftOutlined = adaptIcon(LucideArrowLeft);
const ArrowUpOutlined = adaptIcon(LucideArrowUp);
const BorderInnerOutlined = adaptIcon(LucideSquareDashed);
const BorderOutlined = adaptIcon(LucideSquare);
const CameraOutlined = adaptIcon(LucideCamera);
const CalendarOutlined = adaptIcon(LucideCalendarDays);
const CaretDownOutlined = adaptIcon(LucideChevronDown);
const CaretRightOutlined = adaptIcon(LucideChevronRight);
const CaretUpOutlined = adaptIcon(LucideChevronUp);
const CheckOutlined = adaptIcon(LucideCheck);
const ClockCircleOutlined = adaptIcon(LucideClock3);
const SpeedOutlined = adaptIcon(LucideGauge);
const CloseOutlined = adaptIcon(LucideX);
const CopyOutlined = adaptIcon(LucideCopy);
const CrownOutlined = adaptIcon(LucideCrown);
const DatabaseOutlined = adaptIcon(LucideDatabase);
const DeleteNodeIcon = adaptIcon(LucideSquareX);

// 官方 trash 几何由本地图标提供：lucide-react 1.49 的 Trash 已合并带竖线的 Trash2。
function DeleteOutlined({ size = "1em", ...props }: ComponentProps<typeof TrashIcon> & { size?: string | number }) {
  return <TrashIcon width={size} height={size} {...props} />;
}

// OpenCut 属性面板图标：此处只保留项目自己的 SVG 实现，业务层仍从 AppIcon 获取。
function InspectorExpandIcon({ size = "1em", ...props }: ComponentProps<typeof ArrowExpandIcon> & { size?: string | number }) {
  return <ArrowExpandIcon width={size} height={size} {...props} />;
}

function InspectorBlendIcon({ size = "1em", ...props }: ComponentProps<typeof RainDropIcon> & { size?: string | number }) {
  return <RainDropIcon width={size} height={size} {...props} />;
}

function InspectorEmptyIcon({ size = "1em", ...props }: ComponentProps<typeof Settings05Icon> & { size?: string | number }) {
  return <Settings05Icon width={size} height={size} {...props} />;
}
const DownloadOutlined = adaptIcon(LucideDownload);
const DownOutlined = adaptIcon(LucideChevronDown);
const EditOutlined = adaptIcon(LucidePencil);
const EllipsisOutlined = adaptIcon(LucideMoreHorizontal);
const ExclamationCircleOutlined = adaptIcon(LucideCircleAlert);
const ExpandOutlined = InspectorExpandIcon;
const FolderAddOutlined = adaptIcon(LucideFolderPlus);
const FolderOpenOutlined = adaptIcon(LucideFolderOpen);
const FolderOutlined = adaptIcon(LucideFolder);
const FontSizeOutlined = adaptIcon(LucideType);
const HealthOutlined = adaptIcon(LucideActivity);
const HolderOutlined = adaptIcon(LucideGripVertical);
const GlobeOutlined = adaptIcon(LucideGlobe);
const FullscreenOutlined = adaptIcon(LucideMaximize);
const InfoCircleOutlined = adaptIcon(LucideInfo);
const KeyboardOutlined = adaptIcon(LucideKeyboard);
const LeftOutlined = adaptIcon(LucideChevronLeft);
const LinkOutlined = adaptIcon(LucideLink2);
const LockOutlined = adaptIcon(LucideLock);
const LogoutOutlined = adaptIcon(LucideLogOut);
const DashboardOutlined = adaptIcon(LucideLayoutDashboard);
const MinusOutlined = adaptIcon(LucideMinus);
const PartitionOutlined = adaptIcon(LucideWaypoints);
const PauseCircleFilled = adaptIcon(LucideCirclePause);
const PictureOutlined = adaptIcon(LucideImage);
const PlayCircleFilled = adaptIcon(LucideCirclePlay);
const PlayCircleOutlined = adaptIcon(LucideCirclePlay);
const PlusOutlined = adaptIcon(LucidePlus);
const RedoOutlined = adaptIcon(LucideRedo2);
const ReloadOutlined = adaptIcon(LucideRefreshCw);
const RightOutlined = adaptIcon(LucideChevronRight);
const RobotOutlined = adaptIcon(LucideBot);
const RotateRightOutlined = adaptIcon(LucideRotateCw);
const ScissorOutlined = adaptIcon(LucideScissors);
const SearchOutlined = adaptIcon(LucideSearch);
const SelectOutlined = adaptIcon(LucideMousePointer2);
const SettingOutlined = InspectorEmptyIcon;
const SnippetsOutlined = adaptIcon(LucideClipboard);
const SparklesOutlined = adaptIcon(LucideSparkles);
const StarFilled = adaptIcon(LucideStar);
const StarOutlined = adaptIcon(LucideStar);
const StepBackwardOutlined = adaptIcon(LucideStepBack);
const StepForwardOutlined = adaptIcon(LucideStepForward);
const SunOutlined = adaptIcon(LucideSun);
const MoonOutlined = adaptIcon(LucideMoon);
const ThemeModeOutlined = adaptIcon(LucideMoonStar);
const SwapOutlined = adaptIcon(LucideArrowLeftRight);
const UndoOutlined = adaptIcon(LucideUndo2);
const UploadOutlined = adaptIcon(LucideUpload);
const UserOutlined = adaptIcon(LucideUser);
const VideoCameraOutlined = adaptIcon(LucideVideo);
const WorkflowOutlined = adaptIcon(LucideWorkflow);
const WarningOutlined = adaptIcon(LucideTriangleAlert);
const ZoomInOutlined = adaptIcon(LucideZoomIn);
const ZoomOutOutlined = adaptIcon(LucideZoomOut);
const BlendOutlined = InspectorBlendIcon;
const AlignCenter = adaptIcon(LucideAlignCenter);
const AlignLeft = adaptIcon(LucideAlignLeft);
const AlignRight = adaptIcon(LucideAlignRight);
const Bold = adaptIcon(LucideBold);
const Strikethrough = adaptIcon(LucideStrikethrough);
const Underline = adaptIcon(LucideUnderline);
const Copy = adaptIcon(LucideCopy);
const Crop = adaptIcon(LucideCrop);
const FlipHorizontal = adaptIcon(LucideFlipHorizontal);
const FlipVertical = adaptIcon(LucideFlipVertical);
const Heading1 = adaptIcon(LucideHeading1);
const Heading2 = adaptIcon(LucideHeading2);
const Heading3 = adaptIcon(LucideHeading3);
const Italic = adaptIcon(LucideItalic);
const List = adaptIcon(LucideList);
const ListOrdered = adaptIcon(LucideListOrdered);
const Minus = adaptIcon(LucideMinus);
const Quote = adaptIcon(LucideQuote);
const Type = adaptIcon(LucideType);
const Wand2 = adaptIcon(LucideWand2);
const Minimize2Outlined = adaptIcon(LucideMinimize2);

export type PromptTemplateIcon = ComponentType<{ className?: string; style?: CSSProperties }>;

/**
 * 画布提示词模板 iconKey → 现有画布图标组件（specs/canvas/prompt-template-catalog.md 规则 3）。
 * 管理端与画布端共用；未知或空 key 由 promptTemplateIconOf 回退 wand。
 */
export const PROMPT_TEMPLATE_ICON_COMPONENTS: Record<PromptIconKey, PromptTemplateIcon> = {
  "character-face": CharacterFaceThreeViewIcon,
  "character-three-view": CharacterThreeViewIcon,
  "character-four-view": CharacterFourViewIcon,
  "product-three-view": ProductThreeViewIcon,
  "nine-grid": NineGridIcon,
  "storyboard-25": Storyboard25Icon,
  "storyboard-4": Storyboard4Icon,
  "light-correction": LightCorrectionIcon,
  "predict-forward": Forward3sIcon,
  "predict-back": Back5sIcon,
  "reverse-prompt": ImageToPromptIcon,
  "wand": Wand2,
};

export function promptTemplateIconOf(iconKey: string | null | undefined): PromptTemplateIcon {
  if (iconKey && Object.prototype.hasOwnProperty.call(PROMPT_TEMPLATE_ICON_COMPONENTS, iconKey)) {
    return PROMPT_TEMPLATE_ICON_COMPONENTS[iconKey as PromptIconKey];
  }
  return Wand2;
}

export {
  AlignCenter, AlignLeft, AlignRight,
  ApiOutlined, AppstoreOutlined, ArrowLeftOutlined, ArrowUpOutlined, BlendOutlined, Bold,
  BorderInnerOutlined, BorderOutlined, CalendarOutlined, CameraOutlined, CaretDownOutlined, CaretRightOutlined,
  CaretUpOutlined, CheckOutlined, ClockCircleOutlined, CloseOutlined, Copy, CopyOutlined, Crop, CrownOutlined,
  DashboardOutlined, DatabaseOutlined, DeleteNodeIcon, DeleteOutlined, DownloadOutlined, DownOutlined, EditOutlined, EllipsisOutlined,
  ExclamationCircleOutlined, ExpandOutlined, FlipHorizontal, FlipVertical, FolderAddOutlined,
  FolderOpenOutlined, FolderOutlined, FontSizeOutlined, FullscreenOutlined, GlobeOutlined, Heading1, Heading2,
  Heading3, HealthOutlined, HolderOutlined, InfoCircleOutlined, Italic, KeyboardOutlined, LeftOutlined, LinkOutlined, List, ListOrdered, LockOutlined, LogoutOutlined, Minimize2Outlined, Minus,
MinusOutlined, MoonOutlined, PartitionOutlined, PauseCircleFilled, PictureOutlined,
  PlayCircleFilled, PlayCircleOutlined, PlusOutlined, Quote, RedoOutlined,
  ReloadOutlined, RightOutlined, RobotOutlined, RotateRightOutlined, ScissorOutlined,
  SearchOutlined, SelectOutlined, SettingOutlined, SnippetsOutlined, SparklesOutlined, SpeedOutlined, StarFilled, StarOutlined, StepBackwardOutlined,
  StepForwardOutlined, Strikethrough, SunOutlined, SwapOutlined, ThemeModeOutlined, Type, Underline, UndoOutlined, UploadOutlined, UserOutlined,
VideoCameraOutlined, Wand2, WarningOutlined, WorkflowOutlined, ZoomInOutlined, ZoomOutOutlined,
};

export function LoadingOutlined({
  spin,
  className,
  size = "1em",
  ...props
}: ComponentProps<typeof LoaderCircle> & { spin?: boolean }) {
  const classes = [spin ? "animate-spin" : "", className].filter(Boolean).join(" ");
  return <LoaderCircle {...props} size={size} className={classes || undefined} />;
}
