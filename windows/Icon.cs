using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
class IconMaker {
    static void Main(string[] args){
        using(var b=new Bitmap(64,64))
        using(var g=Graphics.FromImage(b))
        using(var pen=new Pen(Color.White,6))
        using(var brush=new LinearGradientBrush(new Point(2,4),new Point(58,61),Color.FromArgb(44,184,255),Color.FromArgb(54,55,235))){
            g.SmoothingMode=SmoothingMode.AntiAlias;
            var box=new GraphicsPath();
            box.AddArc(1,1,34,34,180,90);box.AddArc(29,1,34,34,270,90);box.AddArc(29,29,34,34,0,90);box.AddArc(1,29,34,34,90,90);box.CloseFigure();
            g.FillPath(brush,box);g.TranslateTransform(32,32);g.RotateTransform(-43);
            for(int i=-13;i<=3;i+=16){
                var ring=new GraphicsPath();ring.AddArc(i-10,-10,20,20,90,180);ring.AddArc(i-1,-10,20,20,270,180);ring.CloseFigure();g.DrawPath(pen,ring);
            }
            using(var stream=File.Create(args[0]))Icon.FromHandle(b.GetHicon()).Save(stream);
        }
    }
}
