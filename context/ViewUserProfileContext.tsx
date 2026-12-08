"use client";

import * as React from "react";
import axios from "axios";
import { ViewUserProfileDialog } from "@/components/dashboard/ViewUserProfileDialog";
import { mapApiUserToProfileCard, type UserProfileCardData } from "@/lib/dashboard/user-profile-card";
import type { ViewUserBadgeOption } from "@/components/dashboard/ViewUserProfileDialog";

type ViewUserProfileContextValue = {
  openUserProfile: (userId: string) => Promise<void>;
  openUserProfileCard: (user: UserProfileCardData) => void;
  closeUserProfile: () => void;
};

const ViewUserProfileContext = React.createContext<ViewUserProfileContextValue | null>(null);

export function useViewUserProfile() {
  const ctx = React.useContext(ViewUserProfileContext);
  if (!ctx) {
    throw new Error("useViewUserProfile must be used within ViewUserProfileProvider");
  }
  return ctx;
}

export function ViewUserProfileProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const [user, setUser] = React.useState<UserProfileCardData | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [failedId, setFailedId] = React.useState<string | null>(null);
  const [failedDenied, setFailedDenied] = React.useState(false);
  const [badges, setBadges] = React.useState<ViewUserBadgeOption[]>([]);

  React.useEffect(() => {
    axios
      .get("/api/admin/badges?locale=ar")
      .then((res) => setBadges(res.data?.badges ?? []))
      .catch(() => {});
  }, []);

  const closeUserProfile = React.useCallback(() => {
    setOpen(false);
    setUser(null);
    setLoading(false);
    setFailedId(null);
  }, []);

  const openUserProfileCard = React.useCallback((u: UserProfileCardData) => {
    setUser(u);
    setFailedId(null);
    setLoading(false);
    setOpen(true);
  }, []);

  const openUserProfile = React.useCallback(async (userId: string) => {
    if (!userId) return;
    setOpen(true);
    setLoading(true);
    setUser(null);
    setFailedId(null);
    try {
      // The light answer: the person and three figures. The donations table loads its own rows.
      const res = await axios.get(`/api/users/${userId}?summary=1`);
      const mapped = mapApiUserToProfileCard(res.data?.user);
      if (!mapped) throw new Error("NOT_A_USER");
      setUser(mapped);
    } catch (error) {
      // Stay open and say so, with a way to try again: a closed dialog and a passing toast read as "nothing happened".
      setUser(null);
      setFailedId(userId);
      setFailedDenied(axios.isAxiosError(error) && error.response?.status === 403);
    } finally {
      setLoading(false);
    }
  }, []);

  const value = React.useMemo(
    () => ({ openUserProfile, openUserProfileCard, closeUserProfile }),
    [openUserProfile, openUserProfileCard, closeUserProfile]
  );

  return (
    <ViewUserProfileContext.Provider value={value}>
      {children}
      <ViewUserProfileDialog
        open={open}
        user={user}
        badges={badges}
        loading={loading}
        failed={failedId ? { denied: failedDenied, retry: () => void openUserProfile(failedId) } : null}
        onOpenChange={(next) => {
          if (!next) closeUserProfile();
          else setOpen(true);
        }}
      />
    </ViewUserProfileContext.Provider>
  );
}
