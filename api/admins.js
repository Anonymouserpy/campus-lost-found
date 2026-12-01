import sql from "./_db.js";
import { sign } from "./_auth.js";
import { hashPassword, isHashed, verifyPassword } from "./_password.js";

const STAFF_ROLES = ["admin", "SSG_Officer", "OSDS_staff"];
const MIN_PASSWORD = 8;

const publicAdmin = (a) => ({
  id: a.id,
  name: a.name,
  staffId: a.staff_id,
  contact: a.contact,
  role: a.role,
  isActive: a.is_active,
  createdAt: a.created_at,
});

// Every management action requires an existing, active administrator.
async function loadRequester(requesterId) {
  if (!requesterId) return null;
  const [requester] = await sql`select * from admins where id = ${requesterId} or staff_id = ${requesterId}`;
  if (!requester || requester.role !== "admin" || requester.is_active === false) return null;
  return requester;
}

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const requester = await loadRequester(req.query?.requesterId);
      if (!requester) return res.status(403).json({ error: "Only an active administrator can view staff accounts." });

      const rows = await sql`select * from admins order by created_at asc`;
      return res.json(rows.map(publicAdmin));
    }

    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    const { action } = req.body || {};

    if (action === "create") {
      const { name, staffId, contact, password, role, requesterId } = req.body;

      const requester = await loadRequester(requesterId);
      if (!requester) return res.status(403).json({ error: "Only an active administrator can create accounts." });

      if (!name || !name.trim()) return res.status(400).json({ error: "Enter the account holder's full name." });
      if (!staffId || !staffId.trim()) return res.status(400).json({ error: "Enter a staff ID." });
      if (!contact || !contact.trim()) return res.status(400).json({ error: "Enter a contact email or phone." });
      if (!password || password.length < MIN_PASSWORD) {
        return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD} characters.` });
      }
      if (!STAFF_ROLES.includes(role)) return res.status(400).json({ error: "Choose a valid role." });

      const id = staffId.trim();
      const existing = await sql`select id from admins where staff_id = ${id} or id = ${id}`;
      if (existing.length > 0) return res.status(409).json({ error: "That staff ID already has an account." });

      const rows = await sql`
        insert into admins (id, name, staff_id, contact, password, role, is_active)
        values (${id}, ${name.trim()}, ${id}, ${contact.trim()}, ${hashPassword(password)}, ${role}, true)
        returning *
      `;
      return res.status(201).json(publicAdmin(rows[0]));
    }

    if (action === "update") {
      const { id, name, contact, role, requesterId } = req.body;
      const requester = await loadRequester(requesterId);
      if (!requester) return res.status(403).json({ error: "Only an active administrator can manage accounts." });

      const [target] = await sql`select * from admins where id = ${id}`;
      if (!target) return res.status(404).json({ error: "That account no longer exists." });
      if (!name || !name.trim()) return res.status(400).json({ error: "Enter the account holder's full name." });
      if (!contact || !contact.trim()) return res.status(400).json({ error: "Enter a contact email or phone." });

      let nextRole = target.role;
      if (role !== undefined && role !== target.role) {
        if (!["SSG_Officer", "OSDS_staff"].includes(role)) {
          return res.status(400).json({ error: "Choose a valid role." });
        }
        if (target.role === "admin") {
          return res.status(400).json({ error: "Administrator accounts keep the admin role." });
        }
        nextRole = role;
      }

      const rows = await sql`
        update admins
        set name = ${name.trim()}, contact = ${contact.trim()}, role = ${nextRole}
        where id = ${target.id}
        returning *
      `;
      return res.json(publicAdmin(rows[0]));
    }

    if (action === "password") {
      const { id, password, requesterId } = req.body;
      const requester = await loadRequester(requesterId);
      if (!requester) return res.status(403).json({ error: "Only an active administrator can manage accounts." });

      const [target] = await sql`select * from admins where id = ${id}`;
      if (!target) return res.status(404).json({ error: "That account no longer exists." });
      if (!password || password.length < MIN_PASSWORD) {
        return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD} characters.` });
      }

      await sql`update admins set password = ${hashPassword(password)} where id = ${target.id}`;
      return res.json({ ok: true });
    }

    if (action === "toggle") {
      const { id, requesterId } = req.body;
      const requester = await loadRequester(requesterId);
      if (!requester) return res.status(403).json({ error: "Only an active administrator can manage accounts." });

      const [target] = await sql`select * from admins where id = ${id}`;
      if (!target) return res.status(404).json({ error: "That account no longer exists." });
      if (target.id === requester.id) {
        return res.status(400).json({ error: "You can't deactivate your own account." });
      }
      if (target.role === "admin") {
        return res.status(400).json({ error: "Administrator accounts can't be deactivated." });
      }

      const rows = await sql`
        update admins set is_active = ${target.is_active === false} where id = ${target.id} returning *
      `;
      return res.json(publicAdmin(rows[0]));
    }

    if (action === "delete") {
      const { id, requesterId } = req.body;
      const requester = await loadRequester(requesterId);
      if (!requester) return res.status(403).json({ error: "Only an active administrator can manage accounts." });

      const [target] = await sql`select * from admins where id = ${id}`;
      if (!target) return res.status(404).json({ error: "That account no longer exists." });
      if (target.id === requester.id) {
        return res.status(400).json({ error: "You can't delete the account you're signed in with." });
      }
      if (target.role === "admin") {
        return res.status(400).json({ error: "Administrator accounts can't be deleted." });
      }

      await sql`delete from admins where id = ${target.id}`;
      return res.json({ ok: true });
    }

    const { staffId, password } = req.body || {};
    if (!staffId || !password) return res.status(400).json({ error: "Enter your staff ID and password." });

    const rows = await sql`select * from admins where staff_id = ${staffId}`;
    if (rows.length === 0) return res.status(401).json({ error: "Invalid staff ID or password." });

    const a = rows[0];
    if (!verifyPassword(password, a.password)) {
      return res.status(401).json({ error: "Invalid staff ID or password." });
    }
    if (a.is_active === false) return res.status(403).json({ error: "This account has been deactivated." });

    // Migrate legacy plain-text passwords to a salted hash on first successful login.
    if (!isHashed(a.password)) {
      try {
        await sql`update admins set password = ${hashPassword(password)} where id = ${a.id}`;
      } catch (e) {
        console.error("Password re-hash failed:", e.message);
      }
    }

    return res.json({
      token: sign({ id: a.id, role: a.role }),
      profile: { id: a.id, role: a.role, name: a.name, contact: a.contact, staffId: a.staff_id },
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: e.message });
  }
}
