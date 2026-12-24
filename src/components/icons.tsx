/** The app's line icons, drawn on a 24-point square in the surrounding text colour. */
type Props = { size?: number; weight?: number; className?: string };
const draw = (paths: React.ReactNode, preset = 22, line = 1.8) =>
  function Icon({ size = preset, weight = line, className }: Props) {
    return (
      <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: "none", display: "block" }}>
        {paths}
      </svg>
    );
  };

export const NotesIcon = draw(<path d="M5 6.5h14M5 12h14M5 17.5h9" />, 23, 1.9);
export const TodoIcon = draw(<><circle cx="12" cy="12" r="8.5" /><path d="M8.3 12.3l2.6 2.6 4.8-5.4" /></>, 23, 1.9);
export const FolderIcon = draw(<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.3a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />, 23, 1.9);
export const BoltIcon = draw(<path d="M13.5 3L5.8 13.2h5.1L9.9 21l8.3-10.9h-5.4z" />, 23, 1.9);
export const MicIcon = draw(<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M6 11.2a6 6 0 0 0 12 0M12 17.3V21" /></>, 28, 2);
export const SearchIcon = draw(<><circle cx="10.8" cy="10.8" r="6.3" /><path d="M15.6 15.6L20 20" /></>);
export const ImportIcon = draw(<><path d="M12 3.8v10.7M8.2 10.9l3.8 3.8 3.8-3.8" /><path d="M5 12.5v5.2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5.2" /></>);
export const BackIcon = draw(<path d="M14.5 5L7.8 12l6.7 7" />);
export const DownIcon = draw(<path d="M5 9l7 6.7L19 9" />);
export const ChevronIcon = draw(<path d="M9.5 6l5.5 6-5.5 6" />, 16, 2.2);
export const PickIcon = draw(<path d="M8 9.5L12 5.5l4 4M8 14.5l4 4 4-4" />, 16, 2.2);
export const MoreIcon = draw(<><circle cx="5.5" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="18.5" cy="12" r="1.2" fill="currentColor" /></>);
export const PlusIcon = draw(<path d="M12 5v14M5 12h14" />);
export const SwipeRightIcon = draw(<path d="M4.5 12h15M13.5 6l6 6-6 6" />);
export const SwipeLeftIcon = draw(<path d="M19.5 12h-15M10.5 6l-6 6 6 6" />);
export const CloseIcon = draw(<path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />, 20, 2);
export const ClockIcon = draw(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.2V12l3.2 2" /></>);
export const SendIcon = draw(<path d="M12 19V5.5M6 11l6-6 6 6" />, 20, 2.4);
export const PlayIcon = draw(<path d="M8 5.2v13.6L19 12z" fill="currentColor" />, 20, 2);
export const PauseIcon = draw(<path d="M8.5 5.5v13M15.5 5.5v13" strokeWidth={4} />, 22, 2);
export const StopIcon = draw(<rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" />, 20, 2);
const fifteen = <text x="12" y="15.4" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="currentColor" stroke="none">15</text>;
export const Back15Icon = draw(<><path d="M5.2 9.2A7.8 7.8 0 1 1 4.2 13M5.4 4.6v4.8h4.8" />{fifteen}</>, 27, 1.6);
export const Ahead15Icon = draw(<><path d="M18.8 9.2A7.8 7.8 0 1 0 19.8 13M18.6 4.6v4.8h-4.8" />{fifteen}</>, 27, 1.6);
export const TrashIcon = draw(<path d="M5 7h14M10 7V4.8h4V7M7 7l.8 12h8.4L17 7" />);
export const WaveIcon = draw(<path d="M4 10.5v3M8 7.5v9M12 4.5v15M16 8v8M20 10.5v3" />);
export const InfoIcon = draw(<><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 7.8v.2" /></>);
export const MoonIcon = draw(<path d="M19.5 14.2A8 8 0 0 1 9.8 4.5a8 8 0 1 0 9.7 9.7z" />);
export const BellIcon = draw(<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5h4" />);
export const CheckIcon = draw(<path d="M5.5 12.5l4.3 4.3L18.5 7.5" />, 20, 2.4);
export const UpIcon = draw(<path d="M12 19V5.5M6 11l6-6 6 6" />, 20, 2);
export const PeopleIcon = draw(<><circle cx="12" cy="8.2" r="3.7" /><path d="M4.8 19.5a7.2 7.2 0 0 1 14.4 0" /></>);
