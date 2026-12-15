import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Bell, Cake, Info, AlertTriangle, MessageSquare, Shield, ShieldCheck } from "lucide-react";
import { auth, db, doc, updateDoc } from "../../firebase";
import { resolveMediaUrl } from "../../lib/api";
import { sanitizeBirthdayPhotoUrl } from "../../lib/cadetBirthday";

export interface Notification {
  id: string;
  title: string;
  message: string;
  type: "Alert" | "Announcement" | "Message" | "Birthday" | "Security" | "Success";
  isRead: boolean;
  ownerUid?: string;
  timestamp: any;
  photoUrl?: string;
  source?: "firestore" | "birthday_reminder";
}

export function NotificationCenter({
  notifications: initialNotifications,
  onMarkRead,
  onMarkAllRead,
}: {
  notifications: Notification[];
  onMarkRead?: (id: string, notif?: Notification) => void;
  onMarkAllRead?: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState(initialNotifications);

  useEffect(() => {
    setNotifications(initialNotifications);
  }, [initialNotifications]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const markAsRead = (id: string) => {
    const target = notifications.find((n) => n.id === id);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    if (onMarkRead) {
      onMarkRead(id, target);
    }
    if (
      target &&
      target.source !== "birthday_reminder" &&
      !target.isRead &&
      auth.currentUser &&
      target.ownerUid === auth.currentUser.uid
    ) {
      void updateDoc(doc(db, "notifications", id), {
        isRead: true,
        readAt: new Date().toISOString(),
      }).catch(() => {});
    }
  };

  const markAllAsRead = () => {
    const uid = auth.currentUser?.uid;
    notifications.forEach((n) => {
      if (n.source !== "birthday_reminder" && !n.isRead && uid && n.ownerUid === uid) {
        void updateDoc(doc(db, "notifications", n.id), {
          isRead: true,
          readAt: new Date().toISOString(),
        }).catch(() => {});
      }
    });
    if (onMarkAllRead) {
      onMarkAllRead();
    }
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  };

  const getTypeStyles = (type: string) => {
    switch (type) {
      case "Alert":
        return { icon: AlertTriangle, color: "text-red-400", bg: "bg-red-400/10" };
      case "Announcement":
        return { icon: Info, color: "text-cyan-400", bg: "bg-cyan-400/10" };
      case "Message":
        return { icon: MessageSquare, color: "text-[#C5A059]", bg: "bg-[#C5A059]/15" };
      case "Birthday":
        return { icon: Cake, color: "text-[#E5C784]", bg: "bg-[#C5A059]/20" };
      case "Security":
        return { icon: Shield, color: "text-[#C5A059]", bg: "bg-[#C5A059]/15" };
      case "Success":
        return { icon: ShieldCheck, color: "text-emerald-400", bg: "bg-emerald-400/10" };
      default:
        return { icon: Bell, color: "text-slate-300", bg: "bg-white/10" };
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-label="Open notifications"
        className="relative p-2.5 bg-white/10 border border-white/15 rounded-xl hover:bg-white/20 transition-all group cursor-pointer"
      >
        <Bell size={20} className="text-slate-200 group-hover:text-[#C5A059] transition-colors" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 w-5 h-5 bg-[#C5A059] text-[#002147] text-[10px] font-black rounded-full flex items-center justify-center border-2 border-[#002147] tabular-nums">
            {unreadCount}
          </span>
        )}
      </button>

      <AnimatePresence>
        {isOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsOpen(false)}
              className="fixed inset-0 z-40 bg-transparent"
            />
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.95 }}
              className="absolute right-0 mt-4 w-80 lg:w-96 glass-card rounded-3xl border border-white/15 shadow-2xl z-50 overflow-hidden"
            >
              <div className="p-6 border-b border-white/10 flex items-center justify-between bg-white/5">
                <div className="flex items-center gap-2">
                  <Bell size={18} className="text-[#C5A059]" />
                  <h3 className="text-sm font-black uppercase tracking-widest text-white">
                    Notifications
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={markAllAsRead}
                  className="text-[10px] font-black uppercase text-[#C5A059] hover:text-amber-300 transition-colors cursor-pointer"
                >
                  Mark all as read
                </button>
              </div>

              <div className="max-h-[400px] overflow-y-auto no-scrollbar py-2">
                {notifications.length > 0 ? (
                  notifications.map((notif) => {
                    const style = getTypeStyles(notif.type);
                    const safePhoto = notif.photoUrl
                      ? resolveMediaUrl(sanitizeBirthdayPhotoUrl(notif.photoUrl))
                      : "";
                    const parsedTime = notif.timestamp?.toDate
                      ? notif.timestamp.toDate()
                      : notif.timestamp
                      ? new Date(notif.timestamp)
                      : null;
                    const timeLabel =
                      parsedTime && !Number.isNaN(parsedTime.getTime())
                        ? parsedTime.toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : "";
                    return (
                      <div
                        key={notif.id}
                        className={`p-4 hover:bg-white/5 transition-colors border-b border-white/5 cursor-pointer ${
                          notif.isRead ? "opacity-65" : "bg-[#C5A059]/10"
                        }`}
                        onClick={() => markAsRead(notif.id)}
                      >
                        <div className="flex gap-3.5">
                          {safePhoto ? (
                            <img
                              src={safePhoto}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 rounded-xl object-cover object-top border border-[#C5A059]/40 shrink-0"
                            />
                          ) : (
                            <div
                              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${style.bg} ${style.color}`}
                            >
                              <style.icon size={20} />
                            </div>
                          )}
                          <div className="flex-grow min-w-0 space-y-1">
                            <div className="flex justify-between items-start gap-2">
                              <h4 className="text-xs font-black text-white uppercase tracking-tight truncate">
                                {notif.title}
                              </h4>
                              {timeLabel && (
                                <span className="text-[9px] font-bold text-slate-400 shrink-0 tabular-nums">
                                  {timeLabel}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-300 leading-relaxed whitespace-pre-line">
                              {notif.message}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="p-12 text-center space-y-3">
                    <div className="w-16 h-16 bg-white/5 rounded-full flex items-center justify-center mx-auto text-slate-600">
                      <Bell size={32} />
                    </div>
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">
                      No notifications yet
                    </p>
                  </div>
                )}
              </div>

              <div className="p-4 border-t border-white/5 bg-white/5 text-center">
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="text-[10px] font-black uppercase text-slate-400 hover:text-white transition-colors cursor-pointer"
                >
                  Close notifications
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
