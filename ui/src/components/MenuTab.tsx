export interface MenuItem {
  label: string;
  disabled?: boolean;
  active?: boolean;
  onClick: () => void;
}

/** One toolbar tab with a dropdown menu. The parent owns which menu is open;
 *  picking an item runs it and closes the menu. */
export default function MenuTab({ label, active, open, onToggle, onClose, items }: {
  label: string;
  active: boolean;        // a mode from this menu is currently engaged
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  items: MenuItem[];
}) {
  return (
    <div className="menu-tab">
      <button className={active || open ? "on" : ""} onClick={onToggle}>
        {label} <span className="caret">▾</span>
      </button>
      {open && (
        <div className="menu-list">
          {items.map((it) => (
            <button key={it.label} disabled={it.disabled}
                    className={it.active ? "on" : ""}
                    onClick={() => {
                      onClose();
                      it.onClick();
                    }}>
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
