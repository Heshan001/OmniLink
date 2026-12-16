package app.omnilink.local;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.ImageView;

// Visible shortcut only. Never polls other apps, clipboard or notifications.
public final class Bubble extends Service {
    private WindowManager wm;
    private ImageView button;
    static volatile boolean showing, reviewRequested;
    @Override public IBinder onBind(Intent i){return null;}
    @Override public int onStartCommand(Intent i,int flags,int id){
        if(i==null||"stop".equals(i.getAction())||!Settings.canDrawOverlays(this)){
            stopSelf();return START_NOT_STICKY;
        }
        if(button!=null)return START_NOT_STICKY;
        NotificationManager nm=getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("shortcut","Floating shortcut",NotificationManager.IMPORTANCE_LOW));
        PendingIntent stop=PendingIntent.getService(this,0,new Intent(this,Bubble.class).setAction("stop"),PendingIntent.FLAG_IMMUTABLE);
        startForeground(21,new Notification.Builder(this,"shortcut").setSmallIcon(R.drawable.mark)
            .setContentTitle("OmniLink shortcut is on").setContentText("Tap the bubble to review a copied link. Hold to hide.")
            .setOngoing(true).addAction(new Notification.Action.Builder(null,"Hide",stop).build()).build());
        wm=getSystemService(WindowManager.class);
        int size=Math.round(54*getResources().getDisplayMetrics().density);
        WindowManager.LayoutParams params=new WindowManager.LayoutParams(size,size,WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE|WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,PixelFormat.TRANSLUCENT);
        params.gravity=Gravity.TOP|Gravity.LEFT;
        params.x=getResources().getDisplayMetrics().widthPixels-size-18;params.y=size*4;
        button=new ImageView(this);button.setImageResource(R.drawable.mark);button.setAlpha(.9f);
        button.setContentDescription("Review copied link on PC. Hold to hide.");
        button.setOnClickListener(v->{reviewRequested=true;startActivity(new Intent(this,Main.class).setAction("app.omnilink.REVIEW")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP));});
        button.setOnTouchListener(new View.OnTouchListener(){
            float sx,sy;int x,y;boolean drag;
            public boolean onTouch(View view,MotionEvent event){
                float dx=event.getRawX()-sx,dy=event.getRawY()-sy;
                switch(event.getActionMasked()){
                    case MotionEvent.ACTION_DOWN:
                        sx=event.getRawX();sy=event.getRawY();x=params.x;y=params.y;drag=false;break;
                    case MotionEvent.ACTION_MOVE:
                        if(Math.hypot(dx,dy)>ViewConfiguration.get(Bubble.this).getScaledTouchSlop())drag=true;
                        if(drag){
                            params.x=Math.max(0,Math.min(getResources().getDisplayMetrics().widthPixels-size,x+Math.round(dx)));
                            params.y=Math.max(0,Math.min(getResources().getDisplayMetrics().heightPixels-size,y+Math.round(dy)));
                            wm.updateViewLayout(view,params);
                        }break;
                    case MotionEvent.ACTION_UP:
                        if(!drag){if(event.getEventTime()-event.getDownTime()>=600)stopSelf();else button.performClick();}
                        break;
                    default:break;
                }
                return true;
            }
        });
        try{wm.addView(button,params);showing=true;}catch(RuntimeException ex){stopSelf();}
        return START_NOT_STICKY;
    }
    @Override public void onTaskRemoved(Intent i){stopSelf();}
    @Override public void onDestroy(){
        if(button!=null&&button.isAttachedToWindow())wm.removeView(button);
        showing=false;super.onDestroy();
    }
}
