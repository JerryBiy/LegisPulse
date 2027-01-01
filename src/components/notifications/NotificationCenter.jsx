import React, { useState, useEffect, useRef } from "react";
import { api } from "@/api/apiClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import XIcon from "@/components/icons/XIcon";
import {
  Bell,
  FileText,
  AlertCircle,
  Check,
  Trash2,
  ExternalLink,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { motion, AnimatePresence } from "framer-motion";
import { useLegislativeSession } from "@/lib/LegislativeSessionContext";

export default function NotificationCenter({
  userId,
  onClose: _onClose = undefined,
  onChange,
}) {
  const { state, selectedSessionId, isReady } = useLegislativeSession();
  const [notifications, setNotifications] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);
  const scopeKey = `${state}:${selectedSessionId ?? "none"}`;
  const activeScopeRef = useRef(scopeKey);
  activeScopeRef.current = scopeKey;

  useEffect(() => {
    let active = true;
    setNotifications([]);
    setUnreadCount(0);

    if (!userId || !isReady || !selectedSessionId) {
      setIsLoading(false);
      return () => {
        active = false;
      };
    }

    setIsLoading(true);
    const loadNotifications = async () => {
      try {
        const notifs = await api.entities.Notification.list(
          selectedSessionId,
          "-created_date",
          50,
          state,
        );
        if (!active) return;
        setNotifications(notifs);
        setUnreadCount(notifs.filter((n) => !n.is_read).length);
      } catch (error) {
        if (active) console.error("Error loading notifications:", error);
      } finally {
        if (active) setIsLoading(false);
      }
    };

    loadNotifications();
    return () => {
      active = false;
    };
  }, [isReady, selectedSessionId, state, userId]);

  const markAsRead = async (notificationId) => {
    const originScope = scopeKey;
    const originSessionId = selectedSessionId;
    const originState = state;
    try {
      await api.entities.Notification.update(
        notificationId,
        { is_read: true },
        originSessionId,
        originState,
      );
      if (originScope !== activeScopeRef.current) return;
      setNotifications((prev) =>
        prev.map((n) =>
          n.id === notificationId ? { ...n, is_read: true } : n,
        ),
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
      onChange?.();
    } catch (error) {
      console.error("Error marking notification as read:", error);
    }
  };

  const markAllAsRead = async () => {
    const originScope = scopeKey;
    const originSessionId = selectedSessionId;
    const originState = state;
    const unreadIds = notifications
      .filter((notification) => !notification.is_read)
      .map((notification) => notification.id);
    try {
      for (const id of unreadIds) {
        await api.entities.Notification.update(
          id,
          { is_read: true },
          originSessionId,
          originState,
        );
      }
      if (originScope !== activeScopeRef.current) return;
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
      setUnreadCount(0);
      onChange?.();
    } catch (error) {
      console.error("Error marking all as read:", error);
    }
  };

  const deleteNotification = async (notificationId) => {
    const originScope = scopeKey;
    const originSessionId = selectedSessionId;
    const originState = state;
    try {
      await api.entities.Notification.delete(
        notificationId,
        originSessionId,
        originState,
      );
      if (originScope !== activeScopeRef.current) return;
      setNotifications((prev) => prev.filter((n) => n.id !== notificationId));
      onChange?.();
    } catch (error) {
      console.error("Error deleting notification:", error);
    }
  };

  const getNotificationIcon = (type) => {
    switch (type) {
      case "tweet_alert":
      case "x_early_alert":
        return <XIcon className="h-5 w-5 text-slate-950" />;
      case "bill_status_change":
        return <FileText className="w-5 h-5 text-green-500" />;
      case "new_bill":
        return <FileText className="w-5 h-5 text-purple-500" />;
      case "bill_mention":
        return <AlertCircle className="w-5 h-5 text-orange-500" />;
      default:
        return <Bell className="w-5 h-5 text-slate-500" />;
    }
  };

  const getPriorityColor = (priority) => {
    switch (priority) {
      case "urgent":
        return "bg-red-100 text-red-800 border-red-200";
      case "high":
        return "bg-orange-100 text-orange-800 border-orange-200";
      case "medium":
        return "bg-blue-100 text-blue-800 border-blue-200";
      case "low":
        return "bg-slate-100 text-slate-800 border-slate-200";
      default:
        return "bg-slate-100 text-slate-800 border-slate-200";
    }
  };

  return (
    <Card className="w-full max-w-2xl">
      <CardHeader className="border-b">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <Bell className="w-5 h-5" />
            Notifications
            {unreadCount > 0 && (
              <Badge className="bg-red-500 text-white">{unreadCount}</Badge>
            )}
          </CardTitle>
          <div className="flex gap-2">
            {unreadCount > 0 && (
              <Button variant="outline" size="sm" onClick={markAllAsRead}>
                <Check className="w-4 h-4 mr-1" />
                Mark all read
              </Button>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0 max-h-[500px] overflow-y-auto">
        {isLoading ? (
          <div className="p-8 text-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto"></div>
            <p className="mt-3 text-sm text-slate-600">
              Loading notifications...
            </p>
          </div>
        ) : notifications.length > 0 ? (
          <div className="divide-y divide-slate-200">
            <AnimatePresence>
              {notifications.map((notification) => (
                <motion.div
                  key={notification.id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, height: 0 }}
                  className={`p-4 hover:bg-slate-50 transition-colors ${
                    !notification.is_read ? "bg-blue-50/50" : ""
                  }`}
                >
                  <div className="flex gap-3">
                    <div className="flex-shrink-0 mt-1">
                      {getNotificationIcon(notification.notification_type)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2 mb-1">
                        <h4 className="font-semibold text-slate-900 text-sm">
                          {notification.title}
                        </h4>
                        <Badge
                          variant="outline"
                          className={`text-xs ${getPriorityColor(notification.priority)}`}
                        >
                          {notification.priority}
                        </Badge>
                      </div>
                      <p className="text-sm text-slate-600 mb-2">
                        {notification.message}
                      </p>
                      {notification.extra?.requires_official_confirmation && (
                        <p className="mb-2 text-xs font-medium text-amber-700">
                          Early alert — awaiting confirmation from LegiScan or
                          official legislative records.
                        </p>
                      )}
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-slate-500">
                          {formatDistanceToNow(
                            new Date(notification.created_date),
                            { addSuffix: true },
                          )}
                        </span>
                        <div className="flex gap-1">
                          {!notification.is_read && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => markAsRead(notification.id)}
                              className="h-7 text-xs"
                            >
                              <Check className="w-3 h-3 mr-1" />
                              Mark read
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => deleteNotification(notification.id)}
                            className="h-7 text-xs text-red-600 hover:text-red-700"
                          >
                            <Trash2 className="w-3 h-3" />
                          </Button>
                          {notification.extra?.x_post_url && (
                            <Button
                              variant="ghost"
                              size="sm"
                              asChild
                              className="h-7 text-xs text-slate-700"
                            >
                              <a
                                href={notification.extra.x_post_url}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <ExternalLink className="mr-1 h-3 w-3" />
                                X post
                              </a>
                            </Button>
                          )}
                        </div>
                      </div>
                      {notification.sent_to_phone && (
                        <Badge
                          variant="outline"
                          className="text-xs mt-2 bg-green-50 text-green-700"
                        >
                          Sent to phone
                        </Badge>
                      )}
                    </div>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        ) : (
          <div className="p-8 text-center">
            <Bell className="w-12 h-12 text-slate-400 mx-auto mb-3" />
            <h4 className="font-semibold text-slate-900 mb-2">
              No notifications
            </h4>
            <p className="text-sm text-slate-600">
              You're all caught up! Notifications will appear here when there
              are updates.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
