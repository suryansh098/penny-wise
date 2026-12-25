"use client";

import type { ReactNode } from "react";

export const ClerkProvider = ({ children }: { children: ReactNode }) => children;
export const UserButton = () => null;
export const SignIn = () => <h1>Sign In</h1>;
export const useAuth = () => ({ isLoaded: true, userId: "browser-test-account" });
