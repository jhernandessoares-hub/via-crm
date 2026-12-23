import { Injectable } from '@nestjs/common';
import { Resend } from 'resend';
import { Logger } from '../logger';

const logger = new Logger('EmailService');

@Injectable()
export class EmailService {
  private readonly resend: Resend | null;
  private readonly from: string;

  constructor() {
    const apiKey = process.env.RESEND_API_KEY;
    this.resend = apiKey ? new Resend(apiKey) : null;
    this.from = process.env.EMAIL_FROM || 'VIA CRM <noreply@viacrm.com.br>';
  }

  private async send(to: string, subject: string, html: string): Promise<void> {
    if (!this.resend) {
      logger.warn(`Email não enviado (RESEND_API_KEY não configurado): ${subject} → ${to}`);
      return;
    }
    try {
      // A Resend devolve a recusa em `error`, sem lançar exceção
      const { error } = await this.resend.emails.send({ from: this.from, to, subject, html });
      if (error) logger.error(`Email recusado: ${subject} → ${to}`, { error: error.message });
    } catch (err) {
      logger.error(`Falha ao enviar email: ${subject} → ${to}`, { error: (err as any)?.message });
    }
  }

  /** Aviso do sistema em parágrafos simples. Os textos são nossos, nunca do usuário final. */
  async sendAviso(to: string, assunto: string, paragrafos: string[]): Promise<void> {
    await this.send(
      to,
      `${assunto} — VIA CRM`,
      `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto">
        <h2 style="color:#1a1a1a">${assunto}</h2>
        ${paragrafos.map((p) => `<p>${p}</p>`).join('')}
        <hr style="border:none;border-top:1px solid #eee;margin:32px 0">
        <p style="color:#999;font-size:12px">VIA CRM · Todos os direitos reservados</p>
      </div>
      `,
    );
  }

  async sendPasswordReset(to: string, resetUrl: string, nome?: string): Promise<void> {
    const greeting = nome ? `Olá, ${nome}!` : 'Olá!';
    await this.send(
      to,
      'Recuperação de senha — VIA CRM',
      `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto">
        <h2 style="color:#1a1a1a">${greeting}</h2>
        <p>Recebemos uma solicitação para redefinir a senha da sua conta no <strong>VIA CRM</strong>.</p>
        <p>Clique no botão abaixo para criar uma nova senha. O link expira em <strong>1 hora</strong>.</p>
        <p style="text-align:center;margin:32px 0">
          <a href="${resetUrl}"
             style="background:#2563eb;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:600">
            Redefinir senha
          </a>
        </p>
        <p style="color:#666;font-size:13px">Se você não solicitou a redefinição, ignore este email — sua senha permanece a mesma.</p>
        <hr style="border:none;border-top:1px solid #eee;margin:32px 0">
        <p style="color:#999;font-size:12px">VIA CRM · Todos os direitos reservados</p>
      </div>
      `,
    );
  }

  async sendWelcome(to: string, nome: string, tenantNome: string): Promise<void> {
    await this.send(
      to,
      `Bem-vindo ao VIA CRM, ${nome}!`,
      `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto">
        <h2 style="color:#1a1a1a">Olá, ${nome}!</h2>
        <p>Sua conta no <strong>VIA CRM</strong> para a empresa <strong>${tenantNome}</strong> foi criada com sucesso.</p>
        <p>Acesse o sistema pelo link enviado pelo seu administrador e comece a gerenciar seus leads.</p>
        <hr style="border:none;border-top:1px solid #eee;margin:32px 0">
        <p style="color:#999;font-size:12px">VIA CRM · Todos os direitos reservados</p>
      </div>
      `,
    );
  }

  async sendInvite(
    to: string,
    nome: string,
    tenantNome: string,
    tenantSlug: string,
    inviteUrl: string,
    loginUrl: string,
  ): Promise<void> {
    await this.send(
      to,
      `Você foi convidado para o VIA CRM — ${tenantNome}`,
      `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto">
        <h2 style="color:#1a1a1a">Olá, ${nome}! 👋</h2>
        <p>Você foi convidado para fazer parte do <strong>VIA CRM</strong> da empresa <strong>${tenantNome}</strong>.</p>
        <p>Para começar, crie sua senha de acesso clicando no botão abaixo:</p>
        <p style="text-align:center;margin:32px 0">
          <a href="${inviteUrl}"
             style="background:#1D9E75;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:600">
            🔐 Criar minha senha de acesso
          </a>
        </p>
        <p style="color:#666;font-size:13px">⏱️ Este link expira em <strong>48 horas</strong>. Depois disso, peça ao seu administrador para reenviar o convite.</p>
        <div style="background:#f8f9fa;border-radius:8px;padding:20px;margin:24px 0">
          <p style="margin:0 0 12px;font-weight:600;color:#1a1a1a">📋 Como acessar depois de criar sua senha</p>
          <p style="margin:0 0 12px;color:#444">Acesse <a href="${loginUrl}" style="color:#2563eb">${loginUrl}</a> e entre com:</p>
          <p style="margin:4px 0;color:#444"><strong>Empresa:</strong> ${tenantSlug}</p>
          <p style="margin:4px 0;color:#444"><strong>E-mail:</strong> ${to}</p>
          <p style="margin:4px 0;color:#444"><strong>Senha:</strong> a que você acabou de criar</p>
        </div>
        <hr style="border:none;border-top:1px solid #eee;margin:32px 0">
        <p style="color:#999;font-size:12px">VIA CRM · Todos os direitos reservados</p>
      </div>
      `,
    );
  }

  async sendNewLeadNotification(
    to: string,
    nome: string,
    leadNome: string,
    origem: string,
  ): Promise<void> {
    await this.send(
      to,
      `Novo lead recebido: ${leadNome}`,
      `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto">
        <h2 style="color:#1a1a1a">Olá, ${nome}!</h2>
        <p>Um novo lead chegou pelo canal <strong>${origem}</strong>:</p>
        <p style="font-size:18px;font-weight:600">${leadNome}</p>
        <p>Acesse o VIA CRM para visualizar e atender este lead.</p>
        <hr style="border:none;border-top:1px solid #eee;margin:32px 0">
        <p style="color:#999;font-size:12px">VIA CRM · Todos os direitos reservados</p>
      </div>
      `,
    );
  }

  async sendTenantSuspended(to: string, tenantNome: string, ownerNome: string): Promise<void> {
    await this.send(
      to,
      `Conta suspensa — ${tenantNome}`,
      `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto">
        <h2 style="color:#1a1a1a">Olá, ${ownerNome}!</h2>
        <p>Informamos que a conta <strong>${tenantNome}</strong> no <strong>VIA CRM</strong> foi
        <span style="color:#dc2626;font-weight:600">suspensa</span>.</p>
        <p>Durante a suspensão, o acesso ao sistema e o recebimento de leads estão temporariamente bloqueados.</p>
        <p>Para mais informações ou para regularizar a situação, entre em contato com o suporte.</p>
        <hr style="border:none;border-top:1px solid #eee;margin:32px 0">
        <p style="color:#999;font-size:12px">VIA CRM · Todos os direitos reservados</p>
      </div>
      `,
    );
  }

  async sendEmailNotFound(to: string): Promise<void> {
    const support = process.env.EMAIL_FROM
      ? process.env.EMAIL_FROM.replace(/^.*<(.+)>$/, '$1')
      : 'suportecrmvia@vexcia.com';
    await this.send(
      to,
      'Recuperação de senha — VIA CRM',
      `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto">
        <h2 style="color:#1a1a1a">Olá!</h2>
        <p>Recebemos uma solicitação de recuperação de senha para este endereço de email, mas ele não está cadastrado no <strong>VIA CRM</strong>.</p>
        <p>Se você é cliente e acredita que isso é um erro, entre em contato com o suporte pelo email <a href="mailto:${support}" style="color:#2563eb">${support}</a>.</p>
        <p style="color:#666;font-size:13px">Se não foi você quem fez essa solicitação, pode ignorar este email.</p>
        <hr style="border:none;border-top:1px solid #eee;margin:32px 0">
        <p style="color:#999;font-size:12px">VIA CRM · Todos os direitos reservados</p>
      </div>
      `,
    );
  }

  async sendTenantActivated(to: string, tenantNome: string, ownerNome: string): Promise<void> {
    await this.send(
      to,
      `Conta reativada — ${tenantNome}`,
      `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto">
        <h2 style="color:#1a1a1a">Olá, ${ownerNome}!</h2>
        <p>A conta <strong>${tenantNome}</strong> no <strong>VIA CRM</strong> foi
        <span style="color:#16a34a;font-weight:600">reativada</span> com sucesso.</p>
        <p>Você já pode acessar o sistema normalmente.</p>
        <hr style="border:none;border-top:1px solid #eee;margin:32px 0">
        <p style="color:#999;font-size:12px">VIA CRM · Todos os direitos reservados</p>
      </div>
      `,
    );
  }
}
