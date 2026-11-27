import { PrismaClient } from "@prisma/client";
import "dotenv/config";
// PROJECT-MAIL: единый список ящиков домена — относительный путь, чтобы seed
// не зависел от алиасов tsconfig.
import { PROJECT_MAILBOXES, getMailDomain, mailboxAddress } from "../src/lib/projectMail";

const prisma = new PrismaClient();

async function main() {
  // A blank domain is intentional: no fictitious mailbox metadata is created.
  const domain = getMailDomain();
  if (process.env.MAIL_DOMAIN?.trim() && !domain) throw new Error("Invalid MAIL_DOMAIN");
  if (domain) {
    // Do not relabel an existing mailbox and its history as another domain.
    const existing = await prisma.projectMailbox.findMany({ select: { localPart: true, address: true } });
    if (existing.some((box) => box.address.toLowerCase() !== `${box.localPart.toLowerCase()}@${domain}`)) {
      throw new Error("MAIL_DOMAIN differs from existing mailboxes; use a new empty database");
    }
    for (const box of PROJECT_MAILBOXES) {
      const address = mailboxAddress(box.localPart);
      await prisma.projectMailbox.upsert({
        where: { localPart: box.localPart },
        update: { label: box.label, purpose: box.purpose, order: box.order },
        create: { address, localPart: box.localPart, label: box.label, purpose: box.purpose, order: box.order },
      });
    }
  } else {
    console.log("MAIL_DOMAIN is not configured; mailbox seed skipped.");
  }

  console.log("Seed completed successfully!");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
