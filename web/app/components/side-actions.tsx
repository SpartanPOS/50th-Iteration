import React from 'react';
import Button from './base/Button';
import gridStyles from './styling/Grid.module.css';
import type { SideActionSlot } from '~/features';

interface SideActionsProps {
  actions: SideActionSlot[];
  onActionClick: (slot: SideActionSlot) => void | Promise<void>;
  handlePayNow: () => void | Promise<void>;
  statusMessage?: string | null;
}

function SideActions({ actions, onActionClick, handlePayNow, statusMessage }: SideActionsProps) {
  return (
    <div className={`side-actions grid grid-cols-2 grid-rows-3 gap-2 max-h-100 ${gridStyles.sideActions}`} id='side-actions'>
      {actions.map(slot => (
        <Button
          key={slot.id}
          type="button"
          className={`action-item ${slot.variant === 'danger' ? 'border-red-500 text-red-700' : ''}`}
          onClick={() => void onActionClick(slot)}
        >
          {slot.label}
        </Button>
      ))}

      <Button key='PayNow' type="button" onClick={() => void handlePayNow()} className='col-span-full'>
        Pay Now
      </Button>

      {statusMessage && (
        <div className='col-span-full text-xs text-center px-2 py-1 rounded bg-neutral-100'>
          {statusMessage}
        </div>
      )}
    </div>
  );
}

export default SideActions;
