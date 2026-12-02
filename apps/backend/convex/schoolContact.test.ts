import { demoSchoolTransportContact } from "@itssb/contracts/fixtures";
import wire from "@itssb/contracts/fixtures/schoolContact.get.ready.json" with { type: "json" };
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const input = {
  officeName: demoSchoolTransportContact.officeName,
  phone: demoSchoolTransportContact.phone ?? "",
  email: demoSchoolTransportContact.email ?? "",
  hours: demoSchoolTransportContact.hours ?? "",
};

async function setup() {
  const t = convexTest(schema, modules);
  const staffId = await t.run(ctx => ctx.db.insert("users", {
    tokenIdentifier: "test|staff", role: "staff", displayName: "Riley Example",
  }));
  return { t, staffId, staff: t.withIdentity({ tokenIdentifier: "test|staff" }),
    applicant: t.withIdentity({ tokenIdentifier: "test|applicant" }) };
}

describe("school transport contact", () => {
  it("lets a signed-in applicant read only the published contact, including before approval", async () => {
    const { t, staff, applicant } = await setup();
    expect(await t.query(api.schoolContact.get, {})).toMatchObject({ status: "access_unavailable" });
    expect(await applicant.query(api.schoolContact.get, {})).toMatchObject({ contact: null });
    expect(await staff.mutation(api.schoolContact.save, input)).toMatchObject({ status: "ok" });
    expect(await applicant.query(api.schoolContact.get, { readKey: "fresh-read" }))
      .toEqual({ ...wire, serverNowMs: expect.any(Number) });
    expect(await staff.mutation(api.schoolContact.clear, {})).toMatchObject({ status: "ok" });
    expect(await applicant.query(api.schoolContact.get, {})).toMatchObject({ contact: null });
  });

  it("preserves the stored contact when writes come from an applicant or offboarded staff", async () => {
    const { t, staffId, staff, applicant } = await setup();
    await staff.mutation(api.schoolContact.save, input);
    await t.run(ctx => ctx.db.patch(staffId, { staffAccessActive: false }));
    for (const caller of [t, applicant, staff]) {
      expect(await caller.mutation(api.schoolContact.save, { ...input, officeName: "Wrong office" }))
        .toMatchObject({ status: "access_unavailable" });
      expect(await caller.mutation(api.schoolContact.clear, {})).toMatchObject({ status: "access_unavailable" });
    }
    expect(await applicant.query(api.schoolContact.get, {})).toMatchObject({ contact: demoSchoolTransportContact });
  });

  it("rejects invalid channels and preserves the only published setting", async () => {
    const { t, staff, applicant } = await setup();
    await staff.mutation(api.schoolContact.save, input);
    for (const update of [
      { phone: "javascript:alert(1)" },
      { email: "office@example.invalid?body=hello" },
      { phone: "", email: "transport..desk@example.invalid" },
      { phone: "", email: "transport@example..invalid" },
      { phone: "", email: "transport@-office.example" },
      { hours: "x".repeat(161) },
    ]) {
      expect(await staff.mutation(api.schoolContact.save, { ...input, ...update })).toMatchObject({ status: "refused", code: "invalid_contact" });
    }
    expect(await staff.mutation(api.schoolContact.save, { ...input, phone: "", email: "" }))
      .toMatchObject({ status: "refused", code: "missing_channel" });
    expect(await applicant.query(api.schoolContact.get, {})).toMatchObject({ contact: demoSchoolTransportContact });
    expect(await staff.mutation(api.schoolContact.save, { ...input, phone: "", hours: "" })).toMatchObject({ status: "ok" });
    expect(await t.run(ctx => ctx.db.query("schoolTransportContact").collect())).toHaveLength(1);
    expect(await applicant.query(api.schoolContact.get, {})).toMatchObject({
      contact: { officeName: input.officeName, phone: null, email: input.email, hours: null },
    });
  });
});
