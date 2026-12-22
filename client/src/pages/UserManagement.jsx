"use client"

import { UserManagement as UserManagementComponent } from "../components/admin/UserManagement"

export default function UserManagement() {
  return (
    <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-5 lg:px-6 py-6">
      <UserManagementComponent />
    </div>
  )
}