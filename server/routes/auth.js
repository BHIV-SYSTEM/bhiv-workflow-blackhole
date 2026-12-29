
// const express = require("express")
// const router = express.Router()
// const jwt = require("jsonwebtoken")
// const User = require("../models/User")
// const authMiddleware = require("../middleware/auth")
// const mongoose = require("mongoose")
// const nodemailer = require("nodemailer")
// require('dotenv').config()


// // Create email transporter
// const transporter = nodemailer.createTransport({
//   service: process.env.EMAIL_SERVICE || "gmail",
//   auth: {
//     user: process.env.EMAIL_USER,
//     pass: process.env.EMAIL_PASSWORD,
//   },
// })
// // console.log(process.env.EMAIL_USER, process.env.EMAIL_PASSWORD)


// // Send role-specific welcome email
// const sendWelcomeEmail = async (user) => {
//   try {
//     const emailSubject = "Welcome to WorkflowAI Management System"
//     let emailContent = ""

//     // Customize email content based on user role
//     if (user.role === "Admin") {
//       emailContent = `
//         <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
//           <h2 style="color: #3b82f6;">Welcome to WorkflowAI, ${user.name}!</h2>
//           <p>Your administrator account has been successfully created.</p>
          
//           <h3 style="color: #1f2937;">As an Administrator, you can:</h3>
//           <ul>
//             <li>Access the complete organization dashboard</li>
//             <li>Create and assign tasks to team members</li>
//             <li>Review task progress and completion status</li>
//             <li>Generate daily progress reports</li>
//             <li>Broadcast notifications to team members</li>
//             <li>Create and manage departments</li>
//           </ul>
          
//           <p>You can also use the "Broadcast Update Progress" button to send reminders to all users to update their task progress.</p>
          
//           <p>The system will automatically generate PDF progress reports that will be delivered to your email.</p>
          
//           <div style="margin-top: 20px;">
//             <a href="${process.env.FRONTEND_URL || "http://localhost:5173"}/dashboard" 
//                style="background-color: #3b82f6; color: white; padding: 10px 15px; text-decoration: none; border-radius: 5px;">
//               Go to Dashboard
//             </a>
//           </div>
          
//           <p style="margin-top: 20px; color: #6b7280; font-size: 0.9em;">
//             If you have any questions, please contact our support team.
//           </p>
//         </div>
//       `
//     } else if (user.role === "Manager") {
//       emailContent = `
//         <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
//           <h2 style="color: #3b82f6;">Welcome to WorkflowAI, ${user.name}!</h2>
//           <p>Your manager account has been successfully created.</p>
          
//           <h3 style="color: #1f2937;">As a Manager, you can:</h3>
//           <ul>
//             <li>Access your department dashboard</li>
//             <li>Create and assign tasks to your team members</li>
//             <li>Review task progress and completion status</li>
//             <li>Generate department progress reports</li>
//             <li>Manage your department's workflow</li>
//           </ul>
          
//           <p>You'll receive daily email notifications about your team's progress and any tasks approaching deadlines.</p>
          
//           <div style="margin-top: 20px;">
//             <a href="${process.env.FRONTEND_URL || "http://localhost:5173"}/dashboard" 
//                style="background-color: #3b82f6; color: white; padding: 10px 15px; text-decoration: none; border-radius: 5px;">
//               Go to Dashboard
//             </a>
//           </div>
          
//           <p style="margin-top: 20px; color: #6b7280; font-size: 0.9em;">
//             If you have any questions, please contact the system administrator.
//           </p>
//         </div>
//       `
//     } else {
//       emailContent = `
//         <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
//           <h2 style="color: #3b82f6;">Welcome to WorkflowAI, ${user.name}!</h2>
//           <p>Your account has been successfully created.</p>
          
//           <h3 style="color: #1f2937;">As a Team Member, you can:</h3>
//           <ul>
//             <li>View tasks assigned to you</li>
//             <li>Update your daily progress on tasks</li>
//             <li>Track your productivity and completion rates</li>
//             <li>Communicate blockers and achievements</li>
//           </ul>
          
//           <p><strong>Important:</strong> You will receive daily email reminders to update your task progress. Regular updates help the team track project status and identify any issues early.</p>
          
//           <p>Each day, please visit the Progress page to:</p>
//           <ul>
//             <li>Set your daily goals</li>
//             <li>Update your progress percentage</li>
//             <li>Note any blockers or challenges</li>
//             <li>Record key achievements</li>
//           </ul>
          
//           <div style="margin-top: 20px;">
//             <a href="${process.env.FRONTEND_URL || "http://localhost:5173"}/progress" 
//                style="background-color: #3b82f6; color: white; padding: 10px 15px; text-decoration: none; border-radius: 5px;">
//               Go to Progress Page
//             </a>
//           </div>
          
//           <p style="margin-top: 20px; color: #6b7280; font-size: 0.9em;">
//             If you have any questions, please contact your department manager.
//           </p>
//         </div>
//       `
//     }

//     const mailOptions = {
//       from: process.env.EMAIL_USER,
//       to: user.email,
//       subject: emailSubject,
//       html: emailContent,
//     }

//     await transporter.sendMail(mailOptions)
//     console.log(`Welcome email sent to ${user.email}`)
//     return true
//   } catch (error) {
//     console.error("Error sending welcome email:", error)
//     return false
//   }
// }

// // Register route
// router.post("/register", async (req, res) => {
//   const { name, email, password, role, department } = req.body

//   try {
//     // Check if user already exists
//     const userExists = await User.findOne({ email })
//     if (userExists) {
//       return res.status(400).json({ error: "User already exists" })
//     }

//     // Validate role
//     const validRoles = ["Admin", "Manager", "User"]
//     if (!validRoles.includes(role)) {
//       return res.status(400).json({ error: "Invalid role" })
//     }

//     // Validate and convert department if provided
//     let departmentId = undefined
//     if (department) {
//       if (mongoose.Types.ObjectId.isValid(department)) {
//         departmentId = new mongoose.Types.ObjectId(department)
//       } else {
//         return res.status(400).json({ error: "Invalid department ID" })
//       }
//     }

//     // Create new user
//     const newUser = new User({
//       name,
//       email,
//       password: password,
//       role,
//       ...(departmentId && { department: departmentId }),
//     })

//     await newUser.save()

//     // JWT payload
//     const payload = {
//       id: newUser.id,
//       name: newUser.name,
//       email: newUser.email,
//       role: newUser.role,
//       department: newUser.department,
//     }

//     // Generate JWT token
//     const token = jwt.sign(payload, process.env.JWT_SECRET || "jwtSecret", {
//       expiresIn: "1h",
//     })

//     // Send welcome email based on role
//     sendWelcomeEmail(newUser).catch((err) => {
//       console.error("Failed to send welcome email:", err)
//       // Continue with registration even if email fails
//     })

//     res.status(201).json({ token, user: payload })
//   } catch (error) {
//     console.error("Registration error:", error)
//     res.status(500).json({ error: "Server error" })
//   }
// })

// // Login route
// router.post("/login", async (req, res) => {
//   const { email, password } = req.body

//   try {
//     // Find the user by email
//     const user = await User.findOne({ email })
//     if (!user) {
//       return res.status(400).json({ error: "Invalid credentials" })
//     }

//     // Check password directly
//     if (password !== user.password) {
//       return res.status(400).json({ error: "Invalid credentials" })
//     }

//     // Create JWT payload
//     const payload = {
//       id: user.id,
//       name: user.name,
//       email: user.email,
//       role: user.role,
//       department: user.department,
//     }

//     // Generate JWT token
//     const token = jwt.sign(payload, process.env.JWT_SECRET || "jwtSecret", {
//       expiresIn: "1h",
//     })

//     res.json({ token, user: payload })
//   } catch (error) {
//     console.error("Login error:", error)
//     res.status(500).json({ error: "Server error" })
//   }
// })

// // Protected route to get user data
// router.get("/me", authMiddleware, async (req, res) => {
//   try {
//     const user = await User.findById(req.user.id).select("-password")
//     if (!user) {
//       return res.status(404).json({ error: "User not found" })
//     }
//     res.json(user)
//   } catch (error) {
//     console.error("Error fetching user:", error)
//     res.status(500).json({ error: "Server error" })
//   }
// })

// module.exports = router




const express = require("express")
const router = express.Router()
const jwt = require("jsonwebtoken")
const { hashPassword, verifyPassword, emitForceLogoutForPasswordChange } = require("../utils/password")
const User = require("../models/User")
const Department = require("../models/Department")
const authMiddleware = require("../middleware/auth")
const adminAuth = require("../middleware/adminAuth") // Manager-or-above gate for /register
const mongoose = require("mongoose")
const nodemailer = require("nodemailer")
const { isValidOrgEmail, ORG_EMAIL_ERROR } = require("../utils/orgEmail")
const { ROLES, normalizeRole, isAdminOrAbove } = require("../utils/roles")
const { signalUserLogin, signalUserLogout, signalSessionResume, signalTaskCreated } = require("../services/karmaClient")
const emsSignals = require("../services/ems_signals")
const auditLogService = require("../services/auditLogService")
require('dotenv').config()

// Transparently upgrade legacy plaintext passwords to bcrypt on verified login/verification
// without bumping `updatedAt` (so audit/updatedAt stays reserved for real account edits).
async function upgradeLegacyPasswordIfNeeded(user, plainPassword) {
  if (!user?._id || typeof User.updateOne !== "function") return
  try {
    const hashed = await hashPassword(plainPassword)
    await User.updateOne({ _id: user._id }, { $set: { password: hashed } })
    user.password = hashed
  } catch (err) {
    console.error("Failed to upgrade legacy password hash:", err?.message || err)
  }
}


// Create email transporter
const transporter = nodemailer.createTransport({
  service: process.env.EMAIL_SERVICE || "gmail",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASSWORD,
  },
})
// console.log(process.env.EMAIL_USER, process.env.EMAIL_PASSWORD)


// Send role-specific welcome email
const sendWelcomeEmail = async (user) => {
  try {
    const emailSubject = "Welcome to WorkflowAI Management System"
    let emailContent = ""

    // Customize email content based on user role
    if (user.role === "Admin") {
      emailContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #3b82f6;">Welcome to WorkflowAI, ${user.name}!</h2>
          <p>Your administrator account has been successfully created.</p>
          
          <h3 style="color: #1f2937;">As an Administrator, you can:</h3>
          <ul>
            <li>Access the complete organization dashboard</li>
            <li>Create and assign tasks to team members</li>
            <li>Review task progress and completion status</li>
            <li>Generate daily progress reports</li>
            <li>Broadcast notifications to team members</li>
            <li>Create and manage departments</li>
          </ul>
          
          <p>You can also use the "Broadcast Update Progress" button to send reminders to all users to update their task progress.</p>
          
          <p>The system will automatically generate PDF progress reports that will be delivered to your email.</p>
          
          <div style="margin-top: 20px;">
            <a href="${process.env.FRONTEND_URL || "http://localhost:5173"}/dashboard" 
               style="background-color: #3b82f6; color: white; padding: 10px 15px; text-decoration: none; border-radius: 5px;">
              Go to Dashboard
            </a>
          </div>
          
          <p style="margin-top: 20px; color: #6b7280; font-size: 0.9em;">
            If you have any questions, please contact our support team.
          </p>
        </div>
      `
    } else if (user.role === "Manager") {
      emailContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #3b82f6;">Welcome to WorkflowAI, ${user.name}!</h2>
          <p>Your manager account has been successfully created.</p>
          
          <h3 style="color: #1f2937;">As a Manager, you can:</h3>
          <ul>
            <li>Access your department dashboard</li>
            <li>Create and assign tasks to your team members</li>
            <li>Review task progress and completion status</li>
            <li>Generate department progress reports</li>
            <li>Manage your department's workflow</li>
          </ul>
          
          <p>You'll receive daily email notifications about your team's progress and any tasks approaching deadlines.</p>
          
          <div style="margin-top: 20px;">
            <a href="${process.env.FRONTEND_URL || "http://localhost:5173"}/dashboard" 
               style="background-color: #3b82f6; color: white; padding: 10px 15px; text-decoration: none; border-radius: 5px;">
              Go to Dashboard
            </a>
          </div>
          
          <p style="margin-top: 20px; color: #6b7280; font-size: 0.9em;">
            If you have any questions, please contact the system administrator.
          </p>
        </div>
      `
    } else {
      emailContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #3b82f6;">Welcome to WorkflowAI, ${user.name}!</h2>
          <p>Your account has been successfully created.</p>
          
          <h3 style="color: #1f2937;">As a Team Member, you can:</h3>
          <ul>
            <li>View tasks assigned to you</li>
            <li>Update your daily progress on tasks</li>
            <li>Track your productivity and completion rates</li>
            <li>Communicate blockers and achievements</li>
          </ul>
          
          <p><strong>Important:</strong> You will receive daily email reminders to update your task progress. Regular updates help the team track project status and identify any issues early.</p>
          
          <p>Each day, please visit the Progress page to:</p>
          <ul>
            <li>Set your daily goals</li>
            <li>Update your progress percentage</li>
            <li>Note any blockers or challenges</li>
            <li>Record key achievements</li>
          </ul>
          
          <div style="margin-top: 20px;">
            <a href="${process.env.FRONTEND_URL || "http://localhost:5173"}/progress" 
               style="background-color: #3b82f6; color: white; padding: 10px 15px; text-decoration: none; border-radius: 5px;">
              Go to Progress Page
            </a>
          </div>
          
          <p style="margin-top: 20px; color: #6b7280; font-size: 0.9em;">
            If you have any questions, please contact your department manager.
          </p>
        </div>
      `
    }

    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: user.email,
      subject: emailSubject,
      html: emailContent,
    }

    await transporter.sendMail(mailOptions)
    console.log(`Welcome email sent to ${user.email}`)
    return true
  } catch (error) {
    console.error("Error sending welcome email:", error)
    return false
  }
}

// Register route — RESTRICTED to authenticated Admin/Manager (and SuperAdmin).
// Self-service public sign-up is disabled: employee accounts are provisioned
// only by authorized personnel. `auth` rejects unauthenticated callers with
// 401; `adminAuth` (Manager-or-above) rejects authenticated non-managers with
// 403. Even admins can only create the standard "User" role here — elevated
// roles go through POST /api/admin/users (canCreateRole matrix).
router.post("/register", authMiddleware, adminAuth, async (req, res) => {
  const { name, email, password, role, department, branch } = req.body
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : ""

  try {
    if (!isValidOrgEmail(normalizedEmail)) {
      return res.status(400).json({ error: ORG_EMAIL_ERROR })
    }

    // Check if user already exists
    const userExists = await User.findOne({ email: normalizedEmail })
    if (userExists) {
      return res.status(400).json({ error: "User already exists" })
    }

    // Even for Admin/Manager callers, this endpoint only ever creates the
    // standard "User" role. Admin, Manager, Floor Manager, Tester, and
    // SuperAdmin accounts must be provisioned via User Management
    // (POST /api/admin/users), which applies the canCreateRole matrix.
    const requestedRole = role !== undefined && role !== null && String(role).trim() !== ""
      ? normalizeRole(role)
      : ROLES.USER;
    if (requestedRole !== ROLES.USER) {
      return res.status(403).json({
        error: "Account creation via this endpoint is restricted to the User role only. Use User Management for elevated roles.",
      })
    }

    // Validate and convert department if provided
    let departmentId = undefined
    if (department) {
      if (mongoose.Types.ObjectId.isValid(department)) {
        departmentId = new mongoose.Types.ObjectId(department)
      } else {
        return res.status(400).json({ error: "Invalid department ID" })
      }
    }

    // Hash password with bcrypt (when provided) and create new user
    const hashedPassword =
      typeof password === "string" && password.length > 0
        ? await hashPassword(password)
        : password

    const newUser = new User({
      name,
      email: normalizedEmail,
      password: hashedPassword,
      role: ROLES.USER,
      branch: branch || 'blackhole_mumbai', // Default to blackhole_mumbai if not provided
      ...(departmentId && { department: departmentId }),
    })

    await newUser.save()

    // Add the new user to the department's members array if a department is specified
    if (departmentId) {
      await Department.findByIdAndUpdate(
        departmentId,
        { $push: { members: newUser._id } },
        { new: true }
      )
    }

    const resolvedCanonical = (newUser.canonicalEmployeeId && newUser.canonicalEmployeeId !== "N/A")
      ? newUser.canonicalEmployeeId
      : (newUser.employeeId && newUser.employeeId !== "N/A" ? newUser.employeeId : null);
    const resolvedEmpId = (newUser.employeeId && newUser.employeeId !== "N/A" ? newUser.employeeId : null) || resolvedCanonical;

    const newUserId = String(newUser._id || newUser.id)

    // JWT payload (standardized with sub, user_id, email, name for MITRA integration)
    const payload = {
      sub: newUserId,
      user_id: newUserId,
      id: newUserId,
      name: newUser.name,
      email: newUser.email,
      role: newUser.role,
      department: newUser.department,
      branch: newUser.branch,
      employeeId: resolvedEmpId,
      canonicalEmployeeId: resolvedCanonical,
      tenantId: newUser.tenantId || "ten-bhiv-core",
      organization: newUser.organization || "BHIV",
      tokenVersion: Number(newUser.tokenVersion) || 0,
    }

    // Generate JWT token (HS256)
    const token = jwt.sign(payload, process.env.JWT_SECRET || "jwtSecret", {
      algorithm: "HS256",
      expiresIn: "180d",
    })

    // Send welcome email based on role
    sendWelcomeEmail(newUser).catch((err) => {
      console.error("Failed to send welcome email:", err)
      // Continue with registration even if email fails
    })

    const cookieOptions = {
      domain: process.env.COOKIE_DOMAIN || ".blackholeinfiverse.com",
      path: "/",
      httpOnly: false,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 180 * 24 * 60 * 60 * 1000,
    };
    try {
      res.cookie("WorkflowToken", token, cookieOptions);
      res.cookie("x-auth-token", token, cookieOptions);
    } catch (e) {}

    res.status(201).json({ token, user: payload })

    // Fire-and-forget PRANA & KARMA signals — registration counts as first login
    const sessionId = `sess_${Date.now()}`;
    try { emsSignals.initializeEmployee(String(newUser._id), sessionId); } catch(e) {}
    signalUserLogin(String(newUser._id)).catch(() => {});
  } catch (error) {
    console.error("Registration error:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Login route
router.post("/login", async (req, res) => {
  const body = req.body || {}
  const { email, password } = body
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : ""

  try {
    if (!normalizedEmail || typeof password !== "string" || password.length === 0) {
      return res.status(400).json({ error: "Invalid credentials" })
    }

    // Find the user by email. Match case-insensitively and tolerate legacy
    // records that stored surrounding whitespace or uppercase characters;
    // the old exact-match query rejected those accounts even with the
    // correct password.
    const escapedEmail = normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const emailPattern = new RegExp(`^\\s*${escapedEmail}\\s*$`, "i")
    const user = await User.findOne({ email: { $regex: emailPattern } })
    if (!user) {
      return res.status(400).json({ error: "Invalid credentials" })
    }

    // Check if user has exited the company
    if (user.stillExist === 0 || user.stillExist === "0") {
      return res.status(403).json({ 
        error: "Your account has been deactivated (marked as exited). Please contact HR/Administrator.",
        code: "ACCOUNT_DEACTIVATED" 
      });
    }

    // Check password: verify both bcrypt hashes and legacy plaintext, and
    // silently upgrade verified legacy plaintext accounts to bcrypt.
    const { isMatch, needsRehash } = await verifyPassword(password, user.password)
    if (!isMatch) {
      return res.status(400).json({ error: "Invalid credentials" })
    }
    if (needsRehash) {
      await upgradeLegacyPasswordIfNeeded(user, password)
    }

    const fallbackFormatted = (user.formattedEmployeeId && user.formattedEmployeeId !== "N/A") ? user.formattedEmployeeId : null;
    const resolvedCanonical = (user.canonicalEmployeeId && user.canonicalEmployeeId !== "N/A" ? user.canonicalEmployeeId : null) || fallbackFormatted;
    const resolvedEmpId = (user.employeeId && user.employeeId !== "N/A" ? user.employeeId : null) || resolvedCanonical;

    const loginUserId = String(user._id || user.id)

    // Create JWT payload (standardized with sub, user_id, email, name for MITRA integration)
    const payload = {
      sub: loginUserId,
      user_id: loginUserId,
      id: loginUserId,
      name: user.name,
      email: user.email,
      role: user.role,
      department: user.department,
      branch: user.branch || 'blackhole_mumbai',
      employeeId: resolvedEmpId,
      canonicalEmployeeId: resolvedCanonical,
      tenantId: user.tenantId || 'ten-bhiv-core',
      organization: user.organization || 'BHIV',
      tokenVersion: Number(user.tokenVersion) || 0,
    }

    // Generate JWT token (HS256)
    const token = jwt.sign(payload, process.env.JWT_SECRET || "jwtSecret", {
      algorithm: "HS256",
      expiresIn: "180d",
    })

    const cookieOptions = {
      domain: process.env.COOKIE_DOMAIN || ".blackholeinfiverse.com",
      path: "/",
      httpOnly: false,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 180 * 24 * 60 * 60 * 1000,
    };
    try {
      res.cookie("WorkflowToken", token, cookieOptions);
      res.cookie("x-auth-token", token, cookieOptions);
    } catch (e) {}

    res.json({ token, user: payload })

    // Fire-and-forget PRANA & KARMA signals
    const sessionId = `sess_${Date.now()}`;
    try { emsSignals.initializeEmployee(String(user._id), sessionId); } catch(e) {}
    signalUserLogin(String(user._id)).catch(() => {});
  } catch (error) {
    console.error("Login error:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Logout route — emits PRANA and KARMA lifecycle signals
router.post("/logout", authMiddleware, async (req, res) => {
  try { emsSignals.stopTracking(String(req.user.id)); } catch(e) {}
  signalUserLogout(String(req.user.id)).catch(() => {});
  res.json({ message: "Logged out" });
})

// Verify admin password for branch switching
router.post("/verify-password", authMiddleware, async (req, res) => {
  const { password } = req.body

  try {
    // Only allow admin or superadmin users
    if (!isAdminOrAbove(req.user)) {
      return res.status(403).json({ error: "Access denied. Admin or SuperAdmin only." })
    }

    if (!password) {
      return res.status(400).json({ error: "Password is required" })
    }

    // Find the user by ID
    const user = await User.findById(req.user.id)
    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    // Verify password against bcrypt hash or legacy plaintext (auto-upgrade if plaintext)
    const { isMatch, needsRehash } = await verifyPassword(password, user.password)
    if (!isMatch) {
      return res.status(400).json({ error: "Invalid password" })
    }
    if (needsRehash) {
      await upgradeLegacyPasswordIfNeeded(user, password)
    }

    res.json({ success: true, message: "Password verified successfully" })
  } catch (error) {
    console.error("Password verification error:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Protected route to get user data & Session recovery
router.get("/me", authMiddleware, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("-password")
    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    // PRANA & KARMA Session Recovery after refresh
    const sessionId = `sess_rec_${Date.now()}`;
    try { emsSignals.initializeEmployee(String(user._id), sessionId); } catch(e) {}
    if (typeof signalSessionResume === 'function') {
      signalSessionResume(String(user._id)).catch(() => {});
    }

    const userObj = user.toObject ? user.toObject() : { ...user };
    const fallbackFormatted = (user.formattedEmployeeId && user.formattedEmployeeId !== "N/A") ? user.formattedEmployeeId : null;
    const resolvedCanonical = (userObj.canonicalEmployeeId && userObj.canonicalEmployeeId !== "N/A" ? userObj.canonicalEmployeeId : null) || fallbackFormatted;
    const resolvedEmpId = (userObj.employeeId && userObj.employeeId !== "N/A" ? userObj.employeeId : null) || resolvedCanonical;

    res.json({
      ...userObj,
      id: String(user._id),
      employeeId: resolvedEmpId,
      canonicalEmployeeId: resolvedCanonical,
      tenantId: userObj.tenantId || "ten-bhiv-core",
      organization: userObj.organization || "BHIV",
      branch: userObj.branch || "blackhole_mumbai",
    })
  } catch (error) {
    console.error("Error fetching user:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Forgot Password - Request password reset
router.post("/forgot-password", async (req, res) => {
  const { email } = req.body
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : ""

  try {
    if (!normalizedEmail) {
      return res.status(200).json({
        message: "If an account exists with this email, a password reset link has been sent."
      })
    }

    // Find user by email
    const user = await User.findOne({ email: normalizedEmail })
    if (!user) {
      // Don't reveal if user exists or not for security
      return res.status(200).json({ 
        message: "If an account exists with this email, a password reset link has been sent." 
      })
    }

    // Generate reset token (random string)
    const resetToken = jwt.sign(
      { id: user.id, email: user.email },
      process.env.JWT_SECRET || "jwtSecret",
      { expiresIn: "1h" } // Token expires in 1 hour
    )

    // Save reset token and expiry to user
    user.resetPasswordToken = resetToken
    user.resetPasswordExpires = Date.now() + 3600000 // 1 hour from now
    await user.save()

    // Create reset URL
    const resetUrl = `${process.env.FRONTEND_URL || "http://localhost:5173"}/reset-password/${resetToken}`

    // Send password reset email
    const emailContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <h2 style="color: #3b82f6;">Password Reset Request</h2>
        <p>Hello ${user.name},</p>
        
        <p>We received a request to reset your password for your WorkflowAI account.</p>
        
        <p>Click the button below to reset your password:</p>
        
        <div style="margin: 30px 0; text-align: center;">
          <a href="${resetUrl}" 
             style="background-color: #3b82f6; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; display: inline-block;">
            Reset Password
          </a>
        </div>
        
        <p>Or copy and paste this link into your browser:</p>
        <p style="background-color: #f3f4f6; padding: 10px; border-radius: 5px; word-break: break-all;">
          ${resetUrl}
        </p>
        
        <p><strong>This link will expire in 1 hour.</strong></p>
        
        <p>If you didn't request a password reset, please ignore this email or contact support if you have concerns.</p>
        
        <hr style="margin: 30px 0; border: none; border-top: 1px solid #e5e7eb;">
        
        <p style="color: #6b7280; font-size: 0.9em;">
          This is an automated email. Please do not reply to this message.
        </p>
      </div>
    `

    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: user.email,
      subject: "Password Reset Request - WorkflowAI",
      html: emailContent,
    }

    await transporter.sendMail(mailOptions)
    console.log(`Password reset email sent to ${user.email}`)

    res.status(200).json({ 
      message: "If an account exists with this email, a password reset link has been sent." 
    })
  } catch (error) {
    console.error("Forgot password error:", error)
    res.status(500).json({ error: "Server error. Please try again later." })
  }
})

// Verify Reset Token - Check if token is valid
router.get("/verify-reset-token/:token", async (req, res) => {
  const { token } = req.params

  try {
    // Verify JWT token
    const decoded = jwt.verify(token, process.env.JWT_SECRET || "jwtSecret")

    // Find user with this token
    const user = await User.findOne({
      _id: decoded.id,
      resetPasswordToken: token,
      resetPasswordExpires: { $gt: Date.now() }, // Check if token hasn't expired
    })

    if (!user) {
      return res.status(400).json({ 
        error: "Password reset token is invalid or has expired." 
      })
    }

    res.status(200).json({ 
      message: "Token is valid",
      email: user.email 
    })
  } catch (error) {
    console.error("Verify reset token error:", error)
    res.status(400).json({ 
      error: "Password reset token is invalid or has expired." 
    })
  }
})

// Reset Password - Update password with valid token
router.post("/reset-password/:token", async (req, res) => {
  const { token } = req.params
  const { password } = req.body

  try {
    // Validate password
    if (!password || password.length < 6) {
      return res.status(400).json({ 
        error: "Password must be at least 6 characters long." 
      })
    }

    // Verify JWT token
    const decoded = jwt.verify(token, process.env.JWT_SECRET || "jwtSecret")

    // Find user with this token
    const user = await User.findOne({
      _id: decoded.id,
      resetPasswordToken: token,
      resetPasswordExpires: { $gt: Date.now() },
    })

    if (!user) {
      return res.status(400).json({ 
        error: "Password reset token is invalid or has expired." 
      })
    }

    // Hash and store the updated password
    user.password = await hashPassword(password)
    user.resetPasswordToken = undefined
    user.resetPasswordExpires = undefined
    await user.save()

    await auditLogService.log(user._id, 'PASSWORD_RESET', 'USER', user._id)
    emitForceLogoutForPasswordChange(req, user._id)

    // Send confirmation email
    const emailContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <h2 style="color: #10b981;">Password Successfully Reset</h2>
        <p>Hello ${user.name},</p>
        
        <p>Your password has been successfully reset.</p>
        
        <p>You can now log in to your account using your new password.</p>
        
        <div style="margin: 30px 0; text-align: center;">
          <a href="${process.env.FRONTEND_URL || "http://localhost:5173"}/login" 
             style="background-color: #3b82f6; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; display: inline-block;">
            Go to Login
          </a>
        </div>
        
        <p>If you didn't make this change, please contact support immediately.</p>
        
        <hr style="margin: 30px 0; border: none; border-top: 1px solid #e5e7eb;">
        
        <p style="color: #6b7280; font-size: 0.9em;">
          This is an automated email. Please do not reply to this message.
        </p>
      </div>
    `

    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: user.email,
      subject: "Password Reset Confirmation - WorkflowAI",
      html: emailContent,
    }

    await transporter.sendMail(mailOptions).catch(err => {
      console.error("Failed to send confirmation email:", err)
    })

    console.log(`Password reset successful for ${user.email}`)

    res.status(200).json({ 
      message: "Password has been reset successfully. You can now log in with your new password." 
    })
  } catch (error) {
    console.error("Reset password error:", error)
    
    if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") {
      return res.status(400).json({ 
        error: "Password reset token is invalid or has expired." 
      })
    }
    
    res.status(500).json({ error: "Server error. Please try again later." })
  }
})

// Google OAuth removed: authentication uses email/password only

module.exports = router

