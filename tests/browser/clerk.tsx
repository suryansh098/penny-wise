"use client";

import type { ReactNode } from "react";

export const ClerkProvider = ({ children }: { children: ReactNode }) => children;
export const UserButton = () => null;
export const useAuth = () => ({ isLoaded: true, userId: "browser-test-account" });
